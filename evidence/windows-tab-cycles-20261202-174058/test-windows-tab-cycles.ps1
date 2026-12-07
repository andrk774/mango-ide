param([string]$Archive='<workspace>\mango-ide\artifacts\win32-x64\Mango-IDE-win32-x64.zip')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$manifest=Get-Content -LiteralPath (Join-Path (Split-Path $archivePath -Parent) 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$entry=@($manifest.packages | Where-Object {$_.file -eq 'Mango-IDE-win32-x64.zip'})
if($entry.Count -ne 1 -or (Get-FileHash -LiteralPath $archivePath).Hash.ToLower() -ne $entry[0].sha256){throw 'Final ZIP manifest/hash mismatch'}
$runId='windows-tab-cycles-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$app=Join-Path $work 'app'
$project=Join-Path $work 'project'
if(Test-Path -LiteralPath $work){throw 'Test workspace must be new'}
New-Item -ItemType Directory -Path $work,$project,$evidence -Force | Out-Null
$summary=[ordered]@{status='RUNNING';startedAt=[DateTime]::UtcNow.ToString('o');sourceCommit=$manifest.mangoCommit;version=$manifest.mangoVersion;zipSha256=$entry[0].sha256;apiRequests=0;scope='Mango regression, not a Codex fix: normal isolated portable app, 20 actual editor-tab/sidebar cycles, no global keyboard/mouse input; draft persistence observed separately'}
function Save-Summary {$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8}
Save-Summary
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-tab-cycles.ps1')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'capture-mango-tab-cycles.cjs') -Destination (Join-Path $evidence 'capture-mango-tab-cycles.cjs')
$process=$null
try{
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($archivePath,$app)
 $binary=Join-Path $app 'Mango IDE.exe'
 $probe=Join-Path $app 'data\extensions\mango-test.tab-observer-0.0.1'
 New-Item -ItemType Directory -Path $probe -Force | Out-Null
 $utf8=New-Object Text.UTF8Encoding($false)
 [IO.File]::WriteAllText((Join-Path $project 'tab-a.txt'),"alpha saved file`n",$utf8)
 [IO.File]::WriteAllText((Join-Path $project 'tab-b.txt'),"beta saved file`n",$utf8)
 [IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='tab-observer';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json),$utf8)
 $observer=@'
exports.activate=async()=>{const vscode=require('vscode'),fs=require('node:fs'),path=require('node:path'),work=process.env.MANGO_TAB_WORK;const report={status:'RUNNING'};try{for(const name of ['tab-a.txt','tab-b.txt'])await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(work,'project',name))),{preview:false});await vscode.commands.executeCommand('mango.open');report.status='PASS';}catch(e){report.status='FAIL';report.error=e.stack;}fs.writeFileSync(path.join(work,'ready.json'),JSON.stringify(report));const timer=setInterval(()=>{if(fs.existsSync(path.join(work,'stop'))){clearInterval(timer);vscode.commands.executeCommand('workbench.action.quit');}},200);};
'@
 [IO.File]::WriteAllText((Join-Path $probe 'extension.js'),$observer,$utf8)
 Copy-Item -LiteralPath (Join-Path $probe 'extension.js') -Destination (Join-Path $evidence 'observer.js')
 $saved=@{}
 Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -eq 'MANGO_TAB_WORK'} | ForEach-Object {$saved[$_.Name]=$_.Value}
 try{
  foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  $env:MANGO_TAB_WORK=$work
  $args=@('--new-window','--skip-welcome','--skip-release-notes','--locale=en','--disable-workspace-trust','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',('"'+$project+'"'))
  $process=Start-Process -FilePath $binary -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $work 'stdout.log') -RedirectStandardError (Join-Path $work 'stderr.log')
  $null=$process.Handle
 }finally{[Environment]::SetEnvironmentVariable('MANGO_TAB_WORK',$null,'Process');foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
 $summary.pid=$process.Id;$summary.binary=$binary;Save-Summary
 & node (Join-Path $PSScriptRoot 'capture-mango-tab-cycles.cjs') $work $evidence
 $captureExit=$LASTEXITCODE
 if(-not $process.WaitForExit(30000)){throw 'Isolated app did not close after tab cycles'}
 if($captureExit -ne 0 -or $process.ExitCode -ne 0){throw 'Tab/sidebar cycle regression failed'}
 $cycles=Get-Content -LiteralPath (Join-Path $evidence 'cycles.json') -Raw -Encoding UTF8 | ConvertFrom-Json
 $summary.visiblePanel=$cycles.visiblePanel;$summary.draftObservation=$cycles.draftObservation;$summary.exitCode=$process.ExitCode;$summary.status='PASS'
}catch{$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally{
 if($process -and -not $process.HasExited){$summary.remainingIsolatedPid=$process.Id}
 foreach($name in @('stdout.log','stderr.log')){if(Test-Path -LiteralPath (Join-Path $work $name)){Copy-Item -LiteralPath (Join-Path $work $name) -Destination (Join-Path $evidence $name)}}
 $summary.completedAt=[DateTime]::UtcNow.ToString('o');Save-Summary
}
Write-Output ('PASS Mango tab cycles: '+$evidence)

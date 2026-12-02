param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$manifest=Get-Content -LiteralPath (Join-Path (Split-Path $archivePath -Parent) 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$entry=@($manifest.packages | Where-Object {$_.file -eq 'Mango-IDE-win32-x64.zip'})
if($entry.Count -ne 1 -or (Get-FileHash -LiteralPath $archivePath).Hash.ToLower() -ne $entry[0].sha256){throw 'Final ZIP manifest/hash mismatch'}
$runId='windows-renderer-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$app=Join-Path $work 'app'
$project=Join-Path $work 'project'
if(Test-Path -LiteralPath $work){throw 'Isolated renderer workspace must be new'}
New-Item -ItemType Directory -Path $work,$project,$evidence -Force | Out-Null
$summary=[ordered]@{status='RUNNING';startedAt=[DateTime]::UtcNow.ToString('o');sourceCommit=$manifest.mangoCommit;version=$manifest.mangoVersion;zipSha256=$entry[0].sha256;apiRequests=0;scope='Normal isolated portable application; explicit workbench renderer crash; native dialog scoped to exact main PID; no global keyboard/mouse injection or GPU setting changes'}
function Save-Summary {$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8}
Save-Summary
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-renderer-recovery.ps1')
foreach($name in @('native-renderer-probe.cjs','capture-renderer-recovery.cjs')){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $evidence $name)}
$process=$null
try{
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($archivePath,$app)
 $binary=Join-Path $app 'Mango IDE.exe'
 $probe=Join-Path $app 'data\extensions\mango-test.renderer-observer-0.0.1'
 New-Item -ItemType Directory -Path $probe -Force | Out-Null
 $utf8=New-Object Text.UTF8Encoding($false)
 [IO.File]::WriteAllText((Join-Path $project 'renderer-buffer.txt'),"saved before crash`n",$utf8)
 [IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='renderer-observer';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json),$utf8)
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-renderer-probe.cjs') -Destination (Join-Path $probe 'extension.js')
 $saved=@{}
 Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -eq 'MANGO_RENDERER_WORK'} | ForEach-Object {$saved[$_.Name]=$_.Value}
 try{
  foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  $env:MANGO_RENDERER_WORK=$work
  $args=@('--new-window','--skip-welcome','--skip-release-notes','--locale=en','--disable-workspace-trust','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',('"'+$project+'"'))
  $process=Start-Process -FilePath $binary -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $work 'stdout.log') -RedirectStandardError (Join-Path $work 'stderr.log')
  $null=$process.Handle
 }finally{[Environment]::SetEnvironmentVariable('MANGO_RENDERER_WORK',$null,'Process');foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
 $summary.pid=$process.Id;$summary.binary=$binary;Save-Summary
 Add-Type -AssemblyName UIAutomationClient
 Add-Type -AssemblyName UIAutomationTypes
 # Observe before Page.crash is sent: waiting for the CDP command to return
 # leaves a gap in which a user could dismiss the native dialog first.
 $captureProcess=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList ('"'+(Join-Path $PSScriptRoot 'capture-renderer-recovery.cjs')+'"'),('"'+$work+'"'),('"'+$evidence+'"'),'initial' -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'initial-capture-stdout.log') -RedirectStandardError (Join-Path $evidence 'initial-capture-stderr.log')
 $null=$captureProcess.Handle
 $summary.capturePid=$captureProcess.Id;Save-Summary
 $condition=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$process.Id)
 $dialog=$null;$reopen=$null
 $windowObservations=@{}
 for($attempt=0;$attempt -lt 360;$attempt++){
  $actual=Get-CimInstance Win32_Process -Filter ('ProcessId='+$process.Id)
  if(-not $actual -or $actual.ExecutablePath -ne $binary){throw 'Isolated main process identity changed; dialog automation refused'}
  if($captureProcess.HasExited -and $captureProcess.ExitCode -ne 0){throw 'Initial render/crash targeting failed'}
  if(-not (Test-Path -LiteralPath (Join-Path $work 'crash-requested'))){Start-Sleep -Milliseconds 250;continue}
  $windows=[Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$condition)
  $matches=@()
  foreach($window in $windows){
   $signature=$window.Current.ClassName+'|'+$window.Current.Name
   if(-not $windowObservations.ContainsKey($signature)){$windowObservations[$signature]=@{name=$window.Current.Name;class=$window.Current.ClassName;processId=$window.Current.ProcessId;firstObservedAt=[DateTime]::UtcNow.ToString('o')}}
   # Native Electron message boxes are top-level owned windows. Never inspect
   # another application's window or traverse the crashed workbench renderer.
   if($window.Current.ClassName -ne '#32770' -and $window.Current.Name -ne 'Mango IDE'){continue}
   $nodes=$window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
   $texts=@($nodes | ForEach-Object {$_.Current.Name})
   if(-not ($texts | Where-Object {$_ -like '*window terminated unexpectedly*'})){continue}
   foreach($node in $nodes){if($node.Current.ProcessId -eq $process.Id -and $node.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $node.Current.Name.Replace('&','') -eq 'Reopen'){$matches+=@{window=$window;button=$node;texts=$texts}}}
  }
  if($matches.Count -gt 1){throw 'Ambiguous crash dialog; no action taken'}
  if($matches.Count -eq 1){$dialog=$matches[0];$reopen=$dialog.button;break}
  Start-Sleep -Milliseconds 250
 }
 @($windowObservations.Values) | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'scoped-native-windows.json') -Encoding UTF8
 if(-not $reopen){throw 'Exact isolated renderer failure dialog/Reopen button not found; no global input attempted'}
 $record=@{status='OBSERVED';processId=$process.Id;windowName=$dialog.window.Current.Name;windowClass=$dialog.window.Current.ClassName;button=$reopen.Current.Name;messages=@($dialog.texts | Where-Object {$_ -like '*terminated unexpectedly*' -or $_ -like '*reopen the window*'});observedAt=[DateTime]::UtcNow.ToString('o');method='UIAutomation InvokePattern scoped to exact isolated executable and PID'}
 $record | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'native-dialog.json') -Encoding UTF8
 $invoke=[Windows.Automation.InvokePattern]$reopen.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
 $invoke.Invoke()
 $summary.nativeDialogObserved=$true;Save-Summary
 if(-not $captureProcess.WaitForExit(15000) -or $captureProcess.ExitCode -ne 0){throw 'Initial capture did not finish successfully'}
 & node (Join-Path $PSScriptRoot 'capture-renderer-recovery.cjs') $work $evidence recovered
 if($LASTEXITCODE -ne 0){throw 'Renderer recovery or dirty-buffer preservation failed'}
 if(-not $process.WaitForExit(30000)){throw 'Recovered isolated application did not quit'}
 if($process.ExitCode -ne 0){throw 'Recovered application exit was not clean'}
 $summary.status='PASS';$summary.exitCode=$process.ExitCode
}catch{$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally{
 if($process -and -not $process.HasExited){$summary.remainingIsolatedPid=$process.Id}
 foreach($name in @('stdout.log','stderr.log')){if(Test-Path -LiteralPath (Join-Path $work $name)){Copy-Item -LiteralPath (Join-Path $work $name) -Destination (Join-Path $evidence $name)}}
 $summary.completedAt=[DateTime]::UtcNow.ToString('o');Save-Summary
}
Write-Output ('PASS renderer recovery: '+$evidence)

param([string]$Archive=(Join-Path $PSScriptRoot '..\artifacts\win32-x64\Mango-IDE-win32-x64.zip'),[string]$Binary)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$runId='windows-resilience-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$app=Join-Path $work 'app'
$project=Join-Path $work 'project'
New-Item -ItemType Directory -Path $work,$evidence,$app,$project -Force | Out-Null
$summary=[ordered]@{runId=$runId;startedAt=[DateTime]::UtcNow.ToString('o');apiRequests=0;status='RUNNING';phases=@();scope='Normal isolated final application. Synthetic-only transport. Actual Windows vault save/restart; storage API failure injected explicitly. Exact isolated process tree killed for crash probes.'}
function Save-Summary {$summary | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8}
Save-Summary
if($Binary) {
 $binary=(Resolve-Path -LiteralPath $Binary).Path
 $app=Split-Path $binary -Parent
 if(Test-Path -LiteralPath (Join-Path $app 'data')){throw 'Use -Archive for a portable package so its profile remains isolated'}
 $profileRoot=Join-Path $work 'profile'
 $extensionRoot=Join-Path $work 'extensions'
 $extraArguments=@(('--user-data-dir="'+$profileRoot+'"'),('--extensions-dir="'+$extensionRoot+'"'))
 $summary.format='EXE'
} else {
 $summary.archive=(Resolve-Path -LiteralPath $Archive).Path
 $summary.archiveSha256=(Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLower()
 Expand-Archive -LiteralPath $Archive -DestinationPath $app
 $binary=Join-Path $app 'Mango IDE.exe'
 $profileRoot=Join-Path $app 'data'
 $extensionRoot=Join-Path $app 'data\extensions'
 $extraArguments=@()
 $summary.format='ZIP'
}
$summary.binary=$binary
$summary.binarySha256=(Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash.ToLower()
$summary.product=Get-Content -LiteralPath (Join-Path $app 'resources\app\product.json') -Raw -Encoding UTF8 | ConvertFrom-Json | Select-Object mangoVersion,commit
Save-Summary
$probe=Join-Path $extensionRoot 'mango-test.resilience-0.0.1'
New-Item -ItemType Directory -Path $probe -Force | Out-Null
$utf8=New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='resilience';displayName='Mango Resilience Verification';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json -Depth 5),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),'exports.activate=async(context)=>{const api=require("vscode");try{await require(process.env.MANGO_RESILIENCE_SCRIPT).run(context,api);}catch(e){console.error(e.stack);}finally{setTimeout(()=>api.commands.executeCommand("workbench.action.quit"),700);}};',$utf8)
$marker=[Guid]::NewGuid().ToString('N')
$saved=@{}
Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -like 'MANGO_RESILIENCE_*' -or $_.Name -eq 'DOCKER_BIN'} | ForEach-Object {$saved[$_.Name]=$_.Value}
foreach($name in @('MANGO_RESILIENCE_SCRIPT','MANGO_RESILIENCE_PHASE','MANGO_RESILIENCE_REPORT','MANGO_RESILIENCE_MARKER','MANGO_RESILIENCE_SIGNAL','DOCKER_BIN')){if(-not $saved.ContainsKey($name)){$saved[$name]=$null}}
try {
 foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
 $env:MANGO_RESILIENCE_SCRIPT=Join-Path $PSScriptRoot 'native-resilience-smoke.cjs'
 $env:MANGO_RESILIENCE_MARKER=$marker
 $env:DOCKER_BIN=Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
 foreach($phase in @('store','verify-storage','verify-session-only','crash-after-message','restore-after-message','crash-inflight','restore-inflight','stop','vault-crash-state')) {
  $env:MANGO_RESILIENCE_PHASE=$phase
  $env:MANGO_RESILIENCE_REPORT=Join-Path $evidence ($phase+'.json')
  $env:MANGO_RESILIENCE_SIGNAL=Join-Path $work ($phase+'.signal')
  $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust')+$extraArguments+@(('"'+$project+'"'))
  $process=Start-Process -FilePath $binary -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence ($phase+'-stdout.log')) -RedirectStandardError (Join-Path $evidence ($phase+'-stderr.log'))
  $null=$process.Handle
  $killed=$false
  if($phase.StartsWith('crash-')) {
   for($i=0;$i -lt 600;$i++){if(Test-Path -LiteralPath $env:MANGO_RESILIENCE_SIGNAL){break};if($process.HasExited){throw ('Crash probe exited before checkpoint: '+$phase)};Start-Sleep -Milliseconds 100}
   if(-not (Test-Path -LiteralPath $env:MANGO_RESILIENCE_SIGNAL)){throw ('Crash probe did not reach durable checkpoint: '+$phase)}
   $actual=Get-CimInstance Win32_Process -Filter ('ProcessId='+$process.Id)
   if($actual.ExecutablePath -ne $binary){throw 'Crash target identity changed'}
   $checkpoint=Get-Content -LiteralPath $env:MANGO_RESILIENCE_REPORT -Raw -Encoding UTF8 | ConvertFrom-Json
   if($checkpoint.status -ne 'READY_FOR_KILL'){throw 'Crash checkpoint was not acknowledged'}
   & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F | Out-Null
   if($LASTEXITCODE -ne 0){throw 'Unable to stop exact isolated application tree'}
   $killed=$true
  }
  if(-not $process.WaitForExit(60000)){throw ('Probe exceeded sixty seconds: '+$phase)}
  $current=Get-Content -LiteralPath $env:MANGO_RESILIENCE_REPORT -Raw -Encoding UTF8 | ConvertFrom-Json
  if($current.status -ne $(if($killed){'READY_FOR_KILL'}else{'PASS'})){throw ('Probe failed: '+$phase)}
  $summary.phases+=@{phase=$phase;report=$env:MANGO_RESILIENCE_REPORT;exitCode=$process.ExitCode;killedAtCheckpoint=$killed;status='PASS';checks=$current.results.Count}
  Save-Summary
  Start-Sleep -Milliseconds 700
 }
 $needle=[Text.Encoding]::UTF8.GetBytes('MANGO_RESILIENCE_VAULT_'+$marker)
 $needle16=[Text.Encoding]::Unicode.GetBytes('MANGO_RESILIENCE_VAULT_'+$marker)
 $scanned=0;$matches=@()
 foreach($file in Get-ChildItem -LiteralPath $profileRoot -Recurse -File){$bytes=[IO.File]::ReadAllBytes($file.FullName);$scanned++;$text=[Text.Encoding]::UTF8.GetString($bytes);$text16=[Text.Encoding]::Unicode.GetString($bytes);if($text.Contains('MANGO_RESILIENCE_VAULT_'+$marker)-or $text16.Contains('MANGO_RESILIENCE_VAULT_'+$marker)){$matches+=$file.FullName}}
 $summary.profileScan=@{files=$scanned;plaintextMatches=$matches.Count;encodings=@('UTF-8','UTF-16LE')}
 if($matches.Count){throw 'Synthetic secret appeared as plaintext in isolated profile'}
 $summary.status='PASS'
} catch {$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally {foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')};$summary.completedAt=[DateTime]::UtcNow.ToString('o');Save-Summary}
Write-Output ('PASS: '+$evidence)

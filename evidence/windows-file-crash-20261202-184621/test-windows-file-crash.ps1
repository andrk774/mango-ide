param([Parameter(Mandatory=$true)][string]$Binary,[ValidateSet('ZIP','EXE')][string]$Format='ZIP')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$binaryPath=(Resolve-Path -LiteralPath $Binary).Path
$app=Split-Path $binaryPath -Parent
if(-not $app.StartsWith((Join-Path $root '.runtime\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Crash test requires an isolated .runtime app'}
$runId='windows-file-crash-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$project=Join-Path $work 'project'
$probe=if($Format -eq 'ZIP'){Join-Path $app 'data\extensions\mango-test.file-crash-0.0.1'}else{Join-Path $work 'extensions\mango-test.file-crash-0.0.1'}
New-Item -ItemType Directory -Path $project,$evidence,$probe -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-file-crash.cjs') -Destination (Join-Path $evidence 'native-file-crash.cjs')
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-file-crash.ps1')
$utf8=New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='file-crash';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json -Depth 4),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),'exports.activate=async(context)=>{const api=require("vscode");try{await require(process.env.MANGO_FILE_CRASH_SCRIPT).run(context,api);}catch(e){console.error(e.stack);}finally{setTimeout(()=>api.commands.executeCommand("workbench.action.quit"),700);}};',$utf8)
$summary=[ordered]@{runId=$runId;format=$Format;binary=$binaryPath;binarySha256=(Get-FileHash -LiteralPath $binaryPath).Hash.ToLower();status='RUNNING';apiRequests=0;phases=@()}
$saved=@{}
Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -like 'MANGO_FILE_CRASH_*'} | ForEach-Object {$saved[$_.Name]=$_.Value}
foreach($name in @('MANGO_FILE_CRASH_SCRIPT','MANGO_FILE_CRASH_PHASE','MANGO_FILE_CRASH_REPORT','MANGO_FILE_CRASH_MARKER','MANGO_FILE_CRASH_SIGNAL')){if(-not $saved.ContainsKey($name)){$saved[$name]=$null}}
try {
 foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
 $env:MANGO_FILE_CRASH_SCRIPT=Join-Path $PSScriptRoot 'native-file-crash.cjs'
 $env:MANGO_FILE_CRASH_MARKER=[Guid]::NewGuid().ToString('N')
 foreach($phase in @('seed','recover')){
  $env:MANGO_FILE_CRASH_PHASE=$phase
  $env:MANGO_FILE_CRASH_REPORT=Join-Path $evidence ($phase+'.json')
  $env:MANGO_FILE_CRASH_SIGNAL=Join-Path $work 'kill.signal'
  $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('"'+$project+'"'))
  if($Format -eq 'EXE'){$arguments+=@(('--user-data-dir="'+(Join-Path $work 'profile')+'"'),('--extensions-dir="'+(Join-Path $work 'extensions')+'"'))}
  $p=Start-Process -FilePath $binaryPath -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence ($phase+'-stdout.log')) -RedirectStandardError (Join-Path $evidence ($phase+'-stderr.log'))
  $null=$p.Handle
  if($phase -eq 'seed'){
   for($i=0;$i -lt 600;$i++){if(Test-Path -LiteralPath $env:MANGO_FILE_CRASH_SIGNAL){break};if($p.HasExited){throw 'Crash app exited before checkpoint'};Start-Sleep -Milliseconds 100}
   if(-not(Test-Path -LiteralPath $env:MANGO_FILE_CRASH_SIGNAL)){throw 'Crash checkpoint timeout'}
   $actual=Get-CimInstance Win32_Process -Filter ('ProcessId='+$p.Id)
   if($actual.ExecutablePath -ne $binaryPath){throw 'Exact isolated crash target identity differs'}
   $record=Get-Content -LiteralPath $env:MANGO_FILE_CRASH_REPORT -Raw -Encoding UTF8 | ConvertFrom-Json
   if($record.status -ne 'READY_FOR_KILL'){throw 'Missing durable crash acknowledgement'}
   & "$env:SystemRoot\System32\taskkill.exe" /PID $p.Id /T /F | Out-Null
   $killExit=$LASTEXITCODE
   # taskkill can report a nonzero code when an Electron child exits during
   # tree enumeration. Verify the actual process state instead of that race.
   if(-not $p.WaitForExit(10000)){throw 'Isolated root process survived crash injection'}
   for($n=0;$n -lt 50;$n++){
    $remaining=@(Get-CimInstance Win32_Process -Filter "Name='Mango IDE.exe'" | Where-Object {$_.ExecutablePath -eq $binaryPath})
    if($remaining.Count -eq 0){break};Start-Sleep -Milliseconds 100
   }
   if($remaining.Count){throw 'Isolated application children survived crash injection'}
   $summary.crashTermination=@{taskkillExitCode=$killExit;rootExited=$true;remainingSameBinaryProcesses=0}
  }
  if(-not $p.WaitForExit(60000)){throw 'Crash phase timeout'}
  $record=Get-Content -LiteralPath $env:MANGO_FILE_CRASH_REPORT -Raw -Encoding UTF8 | ConvertFrom-Json
  if($record.status -ne $(if($phase -eq 'seed'){'READY_FOR_KILL'}else{'PASS'})){throw ('Crash phase failed: '+$phase)}
  $summary.phases+=@{phase=$phase;exitCode=$p.ExitCode;killedAtCheckpoint=($phase -eq 'seed');status='PASS'}
  Start-Sleep -Milliseconds 700
 }
 $summary.status='PASS'
}catch{$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally{
 foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}
 $summary.completedAt=[DateTime]::UtcNow.ToString('o');$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8
 if($summary.status -eq 'PASS'){
  $resolvedProbe=(Resolve-Path -LiteralPath $probe).Path
  $expectedProbe=[IO.Path]::GetFullPath($(if($Format -eq 'ZIP'){Join-Path $app 'data\extensions\mango-test.file-crash-0.0.1'}else{Join-Path $work 'extensions\mango-test.file-crash-0.0.1'}))
  if($resolvedProbe -ne $expectedProbe -or -not $resolvedProbe.StartsWith((Join-Path $root '.runtime\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected probe cleanup path'}
  Remove-Item -LiteralPath $resolvedProbe -Recurse -Force
 }
}
Write-Output ('PASS: '+$evidence)

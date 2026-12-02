param([string]$Archive)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$runId='windows-network-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$app=Join-Path $work 'app'
$probe=Join-Path $app 'data\extensions\mango-test.network-observer-0.0.1'
$project=Join-Path $work 'project'
New-Item -ItemType Directory -Path $app,$project,$evidence -Force | Out-Null
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-network.ps1')
foreach($script in @('native-network-probe.cjs','summarize-network.cjs')){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $script) -Destination (Join-Path $evidence $script)}
if(-not $Archive){$Archive=Join-Path $root 'artifacts\win32-x64\Mango-IDE-win32-x64.zip'}
$archive=(Resolve-Path -LiteralPath $Archive).Path
$manifest=Get-Content -LiteralPath (Join-Path (Split-Path $archive -Parent) 'manifest.json') -Raw | ConvertFrom-Json
$expected=($manifest.packages | Where-Object {$_.file -eq 'Mango-IDE-win32-x64.zip'}).sha256
if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower() -ne $expected){throw 'ZIP hash mismatch'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$app)
New-Item -ItemType Directory -Path $probe -Force | Out-Null
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='network-observer';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),"exports.activate=async()=>{const api=require('vscode');try{await require(process.env.MANGO_NETWORK_PROBE).run(api);}finally{api.commands.executeCommand('workbench.action.quit')}};",$utf8)
$saved=@{}
Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -like 'MANGO_NETWORK_*'} | ForEach-Object {$saved[$_.Name]=$_.Value}
try{
 foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
 $env:MANGO_NETWORK_PROBE=Join-Path $PSScriptRoot 'native-network-probe.cjs'
 $env:MANGO_NETWORK_REPORT=Join-Path $evidence 'probe.json'
 $args=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('--log-net-log="'+(Join-Path $work 'netlog.json')+'"'),('"'+$project+'"'))
 $process=Start-Process -FilePath (Join-Path $app 'Mango IDE.exe') -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'stdout.log') -RedirectStandardError (Join-Path $evidence 'stderr.log')
 $null=$process.Handle
}finally{
 [Environment]::SetEnvironmentVariable('MANGO_NETWORK_PROBE',$null,'Process');[Environment]::SetEnvironmentVariable('MANGO_NETWORK_REPORT',$null,'Process')
 foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}
}
if(-not $process.WaitForExit(60000)){throw ('Network probe still running; inspect isolated process '+$process.Id)}
if($process.ExitCode -ne 0){throw 'Network probe process failed'}
& node (Join-Path $PSScriptRoot 'summarize-network.cjs') $work $evidence $expected
if($LASTEXITCODE -ne 0){throw 'Network analysis failed'}
Write-Output ('Completed network observation: '+$evidence)

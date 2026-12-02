param([Parameter(Mandatory=$true)][string]$Binary,[string]$Format='ZIP')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$binaryPath=(Resolve-Path -LiteralPath $Binary).Path
$runId='windows-files-'+$Format.ToLower()+'-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $projectRoot ('.runtime\'+$runId)
$evidence=Join-Path $projectRoot ('evidence\'+$runId)
$probe=Join-Path $work 'probe'
$workspace=Join-Path $work 'project'
New-Item -ItemType Directory -Path $probe,$workspace,$evidence -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-file-acceptance.cjs') -Destination (Join-Path $evidence 'native-file-acceptance.cjs')
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-files.ps1')
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='mango-file-verification';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};main='extension.js'} | ConvertTo-Json -Depth 4),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),'exports.activate=()=>{};',$utf8)
$saved=@{}
Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -eq 'MANGO_FILE_REPORT'} | ForEach-Object {$saved[$_.Name]=$_.Value}
$saved['MANGO_FILE_REPORT']=$env:MANGO_FILE_REPORT
$saved['MANGO_FILE_FIXTURES']=$env:MANGO_FILE_FIXTURES
try {
 foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
 $env:MANGO_FILE_REPORT=Join-Path $evidence 'report.json'
 $env:MANGO_FILE_FIXTURES=Join-Path $projectRoot 'fixtures'
 $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('--user-data-dir="'+(Join-Path $work 'profile')+'"'),('--extensions-dir="'+(Join-Path $work 'extensions')+'"'),('--extensionDevelopmentPath="'+$probe+'"'),('--extensionTestsPath="'+(Join-Path $PSScriptRoot 'native-file-acceptance.cjs')+'"'),('"'+$workspace+'"'))
 $p=Start-Process -FilePath $binaryPath -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'stdout.log') -RedirectStandardError (Join-Path $evidence 'stderr.log')
 $null=$p.Handle
}finally{foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
Write-Output ('Evidence: '+$evidence)
if(-not $p.WaitForExit(240000)){throw ('File acceptance exceeded four minutes; inspect isolated process '+$p.Id)}
$report=Get-Content -LiteralPath (Join-Path $evidence 'report.json') -Raw -Encoding UTF8 | ConvertFrom-Json
@{format=$Format;binary=$binaryPath;binarySha256=(Get-FileHash -LiteralPath $binaryPath).Hash.ToLower();exitCode=$p.ExitCode;status=$report.status;checks=$report.results.Count} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8
if($p.ExitCode -ne 0 -or $report.status -ne 'PASS'){throw ('File acceptance failed: '+$evidence)}
Write-Output ('PASS: '+$evidence)

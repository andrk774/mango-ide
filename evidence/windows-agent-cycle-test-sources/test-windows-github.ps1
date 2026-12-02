param([Parameter(Mandatory=$true)][string]$Binary,[Parameter(Mandatory=$true)][switch]$Interactive)
$ErrorActionPreference='Stop'
if (-not $Interactive) {throw 'User participation in GitHub browser authorization is required'}
$projectRoot=Split-Path $PSScriptRoot -Parent
$binaryPath=(Resolve-Path -LiteralPath $Binary).Path
$runId='native-github-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $projectRoot ('.runtime\'+$runId)
$evidence=Join-Path $projectRoot ('evidence\'+$runId)
$probe=Join-Path $work 'probe'
$workspace=Join-Path $work 'project'
New-Item -ItemType Directory -Path $probe,$workspace,$evidence -Force | Out-Null
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='mango-github-verification';displayName='Mango GitHub Verification';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json -Depth 4),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),"exports.activate=async()=>{const api=require('vscode');try{await require(process.env.MANGO_GITHUB_SCRIPT).run(api);}catch(e){console.error('GitHub verification failed: '+e.message);}finally{setTimeout(()=>api.commands.executeCommand('workbench.action.quit'),1000);}};",$utf8)
$saved=@{}
Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -eq 'MANGO_GITHUB_REPORT'} | ForEach-Object {$saved[$_.Name]=$_.Value}
$saved['MANGO_GITHUB_REPORT']=$env:MANGO_GITHUB_REPORT
$saved['MANGO_GITHUB_SCRIPT']=$env:MANGO_GITHUB_SCRIPT
try {
    foreach($name in @($saved.Keys)) {[Environment]::SetEnvironmentVariable($name,$null,'Process')}
    $env:MANGO_GITHUB_REPORT=Join-Path $evidence 'report.json'
    $env:MANGO_GITHUB_SCRIPT=Join-Path $PSScriptRoot 'native-github-login.cjs'
    $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('--user-data-dir="'+(Join-Path $work 'profile')+'"'),('--extensions-dir="'+(Join-Path $work 'extensions')+'"'),('--extensionDevelopmentPath="'+$probe+'"'),('"'+$workspace+'"'))
    $p=Start-Process -FilePath $binaryPath -ArgumentList $arguments -WindowStyle Normal -PassThru -RedirectStandardOutput (Join-Path $evidence 'stdout.log') -RedirectStandardError (Join-Path $evidence 'stderr.log')
    $null=$p.Handle
} finally {foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
Write-Output ('GitHub authorization requires the visible Mango window and browser. Evidence: '+$evidence)
if (-not $p.WaitForExit(600000)) {throw ('GitHub authorization is still waiting; inspect visible Mango process '+$p.Id+' without starting another login.')}
$report=Get-Content -LiteralPath (Join-Path $evidence 'report.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($p.ExitCode -ne 0 -or $report.status -ne 'PASS') {throw ('GitHub login did not complete; inspect '+$evidence)}
Write-Output ('PASS: '+$evidence)

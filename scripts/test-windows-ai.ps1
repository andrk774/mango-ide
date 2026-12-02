param([Parameter(Mandatory=$true)][string]$Binary,[switch]$WithoutHostNode)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$binaryPath=(Resolve-Path -LiteralPath $Binary).Path
$privateDirectory=Join-Path $projectRoot '.runtime\openai-tests'
$configPath=Join-Path $privateDirectory 'config.json'
$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($config.budgetUsd -ne 1) {throw 'Native AI verification must retain the existing user-approved USD 1 total ledger'}
$runId='native-ai-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$workRoot=Join-Path $projectRoot ('.runtime\'+$runId)
$evidenceRoot=Join-Path $projectRoot ('evidence\'+$runId)
$probe=Join-Path $workRoot 'probe'
$workspace=Join-Path $workRoot 'project'
$state=Join-Path $workRoot 'controller-state'
New-Item -ItemType Directory -Path $probe,$workspace,$state,$evidenceRoot -Force | Out-Null
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='mango-native-ai-probe';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};main='extension.js'} | ConvertTo-Json),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),'exports.activate=()=>{};',$utf8)
$outcomes=@()
foreach($phase in @('live','restore')) {
    $reportPath=Join-Path $evidenceRoot ($phase+'.json')
    $saved=@{}
    foreach($name in @('PATH','MANGO_TEST_OPENAI_KEY','MANGO_NATIVE_AI_STATE','MANGO_NATIVE_AI_REPORT','MANGO_NATIVE_AI_PHASE','MANGO_NATIVE_AI_CONFIG','MANGO_NATIVE_AI_LEDGER','DOCKER_BIN')) {$saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
    Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE'} | ForEach-Object {$saved[$_.Name]=$_.Value}
    $pointer=[IntPtr]::Zero
    try {
        foreach($name in @($saved.Keys | Where-Object {$_ -like 'VSCODE_*' -or $_ -eq 'ELECTRON_RUN_AS_NODE'})) {[Environment]::SetEnvironmentVariable($name,$null,'Process')}
        $env:MANGO_NATIVE_AI_STATE=$state
        $env:MANGO_NATIVE_AI_REPORT=$reportPath
        $env:MANGO_NATIVE_AI_PHASE=$phase
        $env:MANGO_NATIVE_AI_CONFIG=$configPath
        $env:MANGO_NATIVE_AI_LEDGER=Join-Path $privateDirectory 'ledger'
        if (-not $env:DOCKER_BIN) {$env:DOCKER_BIN=Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'}
        if (-not (Test-Path -LiteralPath $env:DOCKER_BIN)) {throw 'Docker executable missing'}
        if ($phase -eq 'live') {
            $secret=Get-Content -LiteralPath (Join-Path $privateDirectory 'key.dpapi') | ConvertTo-SecureString
            $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
            $env:MANGO_TEST_OPENAI_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        } else {$env:MANGO_TEST_OPENAI_KEY=$null}
        if ($WithoutHostNode) {
            $env:PATH=(($env:PATH -split ';' | Where-Object {$_ -and -not (Test-Path -LiteralPath (Join-Path $_.Trim('"') 'node.exe'))}) -join ';')
            $nodeProbe=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\where.exe') -ArgumentList 'node' -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $workRoot ($phase+'-node-path.txt')) -RedirectStandardError (Join-Path $workRoot ($phase+'-node-path-errors.txt'))
            if ($nodeProbe.ExitCode -ne 1) {throw 'Host Node absence could not be verified'}
        }
        $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('--user-data-dir="'+(Join-Path $workRoot 'profile')+'"'),('--extensions-dir="'+(Join-Path $workRoot 'extensions')+'"'),('--extensionDevelopmentPath="'+$probe+'"'),('--extensionTestsPath="'+(Join-Path $PSScriptRoot 'native-ai-smoke.cjs')+'"'),('"'+$workspace+'"'))
        $process=Start-Process -FilePath $binaryPath -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidenceRoot ($phase+'-stdout.log')) -RedirectStandardError (Join-Path $evidenceRoot ($phase+'-stderr.log'))
        $null=$process.Handle
    } finally {
        foreach($item in $saved.GetEnumerator()) {[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}
        if ($pointer -ne [IntPtr]::Zero) {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
    }
    if (-not $process.WaitForExit(360000)) {throw ('Native AI check exceeded six minutes. Inspect isolated PID '+$process.Id+'; reconcile any outstanding model charge before repeating.')}
    if (-not (Test-Path -LiteralPath $reportPath)) {throw ('Missing native AI report: '+$reportPath)}
    $report=Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $required=if($phase -eq 'live'){14}else{2}
    $passed=$process.ExitCode -eq 0 -and -not $report.error -and $report.results.Count -eq $required -and @($report.results | Where-Object {$_.status -ne 'PASS'}).Count -eq 0
    $outcomes+=@{phase=$phase;exitCode=$process.ExitCode;passed=$passed;checks=$report.results.Count;requests=$report.requests.Count;report=$reportPath}
    @{binary=$binaryPath;binarySha256=(Get-FileHash -LiteralPath $binaryPath -Algorithm SHA256).Hash.ToLower();hostNodeRemovedFromPath=[bool]$WithoutHostNode;sharedBudgetUsd=1;phases=$outcomes} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceRoot 'summary.json') -Encoding UTF8
    if (-not $passed) {throw ('Native AI verification failed; inspect '+$evidenceRoot)}
}
Write-Output ('PASS: '+$evidenceRoot)

param([Parameter(Mandatory=$true)][string]$Binary, [ValidateRange(1,3)][int]$Runs=3, [switch]$WithoutHostNode)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$binaryPath = (Resolve-Path -LiteralPath $Binary).Path
$runId = 'package-smoke-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
$workRoot = Join-Path $projectRoot ('.runtime\' + $runId)
$evidenceRoot = Join-Path $projectRoot ('evidence\' + $runId)
$probe = Join-Path $workRoot 'probe'
New-Item -ItemType Directory -Path $probe,$evidenceRoot -Force | Out-Null
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='mango-package-probe';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};main='extension.js'} | ConvertTo-Json),$utf8NoBom)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),'exports.activate=()=>{};',$utf8NoBom)
$outcomes = @()
for ($iteration=1; $iteration -le $Runs; $iteration++) {
    $workspace = Join-Path $workRoot ('project-' + $iteration)
    New-Item -ItemType Directory -Path $workspace -Force | Out-Null
    $arguments = @('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',
        ('--user-data-dir="' + (Join-Path $workRoot ('profile-' + $iteration)) + '"'),
        ('--extensions-dir="' + (Join-Path $workRoot 'extensions') + '"'),
        ('--extensionDevelopmentPath="' + $probe + '"'),
        ('--extensionTestsPath="' + (Join-Path $PSScriptRoot 'native-package-smoke.cjs') + '"'),
        ('"' + $workspace + '"'))
    $startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $savedPath = $env:PATH
    $toolingEnvironment = @{}
    Get-ChildItem Env: | Where-Object { $_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' } | ForEach-Object { $toolingEnvironment[$_.Name] = $_.Value }
    try {
        # A desktop launch must not inherit the automation host's extension entry point, IPC or caches.
        foreach ($entry in $toolingEnvironment.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$null,'Process') }
        if ($WithoutHostNode) {
            $env:PATH = (($savedPath -split ';' | Where-Object { $_ -and -not (Test-Path -LiteralPath (Join-Path $_.Trim('"') 'node.exe')) }) -join ';')
            $nodeProbeProcess = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\where.exe') -ArgumentList 'node' -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $workRoot ('node-path-' + $iteration + '.txt')) -RedirectStandardError (Join-Path $workRoot ('node-path-' + $iteration + '-stderr.txt'))
            if ($nodeProbeProcess.ExitCode -ne 1) { throw 'Host Node was found or its absence could not be verified' }
        }
        $process = Start-Process -FilePath $binaryPath -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidenceRoot ('run-' + $iteration + '-stdout.log')) -RedirectStandardError (Join-Path $evidenceRoot ('run-' + $iteration + '-stderr.log'))
        # Retain the native handle before exit; Windows PowerShell can otherwise lose ExitCode.
        $null = $process.Handle
    } finally { $env:PATH = $savedPath; foreach ($entry in $toolingEnvironment.GetEnumerator()) { [Environment]::SetEnvironmentVariable($entry.Key,$entry.Value,'Process') } }
    if (-not $process.WaitForExit(60000)) { throw ('Package smoke exceeded 60s; inspect isolated process ' + $process.Id + ' and ' + $workspace) }
    $reportPath = Join-Path $workspace 'package-smoke.json'
    if (-not (Test-Path -LiteralPath $reportPath)) {
        @{binary=$binaryPath;run=$iteration;pid=$process.Id;exitCode=$process.ExitCode;missingReport=$true} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceRoot 'launch-failure.json') -Encoding UTF8
        throw ('Native report missing: ' + $workspace)
    }
    Copy-Item -LiteralPath $reportPath -Destination (Join-Path $evidenceRoot ('run-' + $iteration + '.json'))
    $report = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($report.language -ne 'ru') { throw 'Russian UI was not selected on a fresh profile' }
    Write-Output ('PASS: native UI language = ' + $report.language)
    $outcome = @{run=$iteration;exitCode=$process.ExitCode;readyMs=($report.readyAt-$startedAt);passed=($process.ExitCode -eq 0 -and -not $report.error -and $report.results.Count -eq 7)}
    $outcomes += $outcome
    @{binary=$binaryPath;binarySha256=(Get-FileHash -LiteralPath $binaryPath -Algorithm SHA256).Hash.ToLower();hostNodeRemovedFromPath=[bool]$WithoutHostNode;runs=$outcomes} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceRoot 'summary.json') -Encoding UTF8
    if (-not $outcome.passed) { throw ('Native smoke failed; inspect ' + $evidenceRoot) }
}
Write-Output ('PASS: ' + $evidenceRoot)

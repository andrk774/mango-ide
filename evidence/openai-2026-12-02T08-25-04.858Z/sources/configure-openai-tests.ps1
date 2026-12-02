param([switch]$Run)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$privateDirectory = Join-Path $projectRoot '.runtime\openai-tests'
$configFile = Join-Path $privateDirectory 'config.json'
$keyFile = Join-Path $privateDirectory 'key.dpapi'
if (-not $Run) {
    New-Item -ItemType Directory -Path $privateDirectory -Force | Out-Null
    $modelName = Read-Host 'OpenAI model identifier'
    $inputPrice = [double](Read-Host 'Input USD per million tokens (verified upper price)')
    $outputPrice = [double](Read-Host 'Output USD per million tokens (verified upper price)')
    $budgetLimit = [double](Read-Host 'Maximum total test budget USD (0.01 to 10)')
    if ([string]::IsNullOrWhiteSpace($modelName) -or $inputPrice -le 0 -or $outputPrice -le 0 -or $budgetLimit -lt 0.01 -or $budgetLimit -gt 10 -or [double]::IsInfinity($inputPrice) -or [double]::IsInfinity($outputPrice) -or [double]::IsNaN($inputPrice) -or [double]::IsNaN($outputPrice) -or [double]::IsNaN($budgetLimit)) { throw 'Invalid configuration' }
    $secretKey = Read-Host 'OpenAI API key (hidden; encrypted for current Windows user)' -AsSecureString
    if ($secretKey.Length -lt 10) { throw 'Empty or invalid key' }
    $secretKey | ConvertFrom-SecureString | Set-Content -LiteralPath $keyFile -Encoding ASCII
    @{model=$modelName;inputUsdPerMillion=$inputPrice;outputUsdPerMillion=$outputPrice;budgetUsd=$budgetLimit;configuredAt=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8
    Write-Output 'Saved locally with Windows DPAPI. No API request sent. No key printed.'
} else {
    $secretKey = Get-Content -LiteralPath $keyFile | ConvertTo-SecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secretKey)
    $previousKey = $env:MANGO_TEST_OPENAI_KEY
    try {
        $env:MANGO_TEST_OPENAI_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        & node (Join-Path $PSScriptRoot 'test-openai-real.cjs') $configFile
        $resultCode = $LASTEXITCODE
    } finally {
        $env:MANGO_TEST_OPENAI_KEY = $previousKey
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
    exit $resultCode
}

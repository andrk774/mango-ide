param([string]$InstallPath = 'C:\BuildTools\MangoIDE')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$installerDirectory = Join-Path $projectRoot '.runtime\installers'
New-Item -ItemType Directory -Path $installerDirectory -Force | Out-Null
$bootstrapper = Join-Path $installerDirectory 'vs_BuildTools.exe'
if (-not (Test-Path -LiteralPath $bootstrapper)) {
    Invoke-WebRequest -Uri 'https://aka.ms/vs/stable/vs_buildtools.exe' -OutFile $bootstrapper -UseBasicParsing
}
$signature = Get-AuthenticodeSignature -LiteralPath $bootstrapper
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw 'The bootstrapper must have a valid Microsoft Authenticode signature.'
}
$arguments = @('--quiet','--wait','--norestart','--nocache','--installPath',('"'+$InstallPath+'"'),
    '--add','Microsoft.VisualStudio.Workload.VCTools',
    '--add','Microsoft.VisualStudio.Component.Windows11SDK.26100',
    '--add','Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre',
    '--add','Microsoft.VisualStudio.Component.VC.ATL.Spectre',
    '--add','Microsoft.VisualStudio.Component.VC.ATLMFC.Spectre')
$installation = Start-Process -FilePath $bootstrapper -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait
$evidenceDirectory = Join-Path $projectRoot 'evidence'
New-Item -ItemType Directory -Path $evidenceDirectory -Force | Out-Null
[ordered]@{
    completedAt = [DateTime]::UtcNow.ToString('o')
    exitCode = $installation.ExitCode
    installPath = $InstallPath
    bootstrapperVersion = (Get-Item -LiteralPath $bootstrapper).VersionInfo.FileVersion
    bootstrapperSha256 = (Get-FileHash -LiteralPath $bootstrapper -Algorithm SHA256).Hash.ToLower()
    signatureStatus = [string]$signature.Status
    signer = $signature.SignerCertificate.Subject
    arguments = $arguments
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'windows-toolchain-install.json') -Encoding UTF8
if ($installation.ExitCode -notin @(0,3010)) { throw "Build Tools installer failed: $($installation.ExitCode). Inspect dd_bootstrapper/dd_setup logs in TEMP." }
if ($installation.ExitCode -eq 3010) { Write-Output 'Installation requires a restart before building.' }
Write-Output ('Build tools installed at '+$InstallPath+'. No Mango build or publication has been started by this script.')

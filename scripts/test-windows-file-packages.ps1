param([Parameter(Mandatory=$true)][string]$Archive,[Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$installerPath=(Resolve-Path -LiteralPath $Installer).Path
$runId='windows-file-packages-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$portable=Join-Path $work 'portable'
$installed=Join-Path $work 'installed'
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{618DE8DB-161D-4AF9-89AD-5080FBD40F41}_is1'
if(Test-Path -LiteralPath $registry){throw 'An existing Mango install is registered; isolated test must not overwrite it'}
New-Item -ItemType Directory -Path $work,$evidence -Force | Out-Null
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-file-packages.ps1')
$summary=[ordered]@{startedAt=[DateTime]::UtcNow.ToString('o');archive=$archivePath;archiveSha256=(Get-FileHash -LiteralPath $archivePath).Hash.ToLower();installer=$installerPath;installerSha256=(Get-FileHash -LiteralPath $installerPath).Hash.ToLower();status='RUNNING';apiRequests=0}
try {
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($archivePath,$portable)
 & (Join-Path $PSScriptRoot 'test-windows-files.ps1') -Binary (Join-Path $portable 'Mango IDE.exe') -Format ZIP
 & (Join-Path $PSScriptRoot 'test-windows-file-crash.ps1') -Binary (Join-Path $portable 'Mango IDE.exe') -Format ZIP
 $p=Start-Process -FilePath $installerPath -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/NOICONS',('/DIR="'+$installed+'"'),'/MERGETASKS="!desktopicon,!quicklaunchicon,!addcontextmenufiles,!addcontextmenufolders,!associatewithfiles,!addtopath,!runcode"',('/LOG="'+(Join-Path $evidence 'install.log')+'"') -WindowStyle Hidden -PassThru
 $null=$p.Handle;$p.WaitForExit();$summary.installExitCode=$p.ExitCode;if($p.ExitCode -ne 0){throw 'Installer failed'}
 & (Join-Path $PSScriptRoot 'test-windows-files.ps1') -Binary (Join-Path $installed 'Mango IDE.exe') -Format EXE
 & (Join-Path $PSScriptRoot 'test-windows-file-crash.ps1') -Binary (Join-Path $installed 'Mango IDE.exe') -Format EXE
 $summary.status='PASS'
}catch{$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally{
 if(Test-Path -LiteralPath $registry){
  $registered=(Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\')
  $expected=[IO.Path]::GetFullPath($installed).TrimEnd('\')
  if($registered -ne $expected -or -not $expected.StartsWith((Join-Path $root '.runtime\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Registry not pointing to isolated target; uninstall not attempted'}
  $p=Start-Process -FilePath (Join-Path $installed 'unins000.exe') -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/LOG="'+(Join-Path $evidence 'uninstall.log')+'"') -WindowStyle Hidden -PassThru
  $null=$p.Handle;$p.WaitForExit();$summary.uninstall=@{exitCode=$p.ExitCode;removed=(-not(Test-Path -LiteralPath (Join-Path $installed 'Mango IDE.exe')));registryRemoved=(-not(Test-Path -LiteralPath $registry))}
  if($p.ExitCode -ne 0 -or -not $summary.uninstall.removed -or -not $summary.uninstall.registryRemoved){$summary.status='FAIL';$summary.error='Isolated uninstall failed'}
 }
 $summary.completedAt=[DateTime]::UtcNow.ToString('o');$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8
}
if($summary.status -ne 'PASS'){throw ('File packages did not pass: '+$evidence)}
Write-Output ('PASS: '+$evidence)

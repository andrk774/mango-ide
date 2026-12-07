$ErrorActionPreference='Stop'
Set-Location -LiteralPath '<workspace>\mango-ide'
$root=(Get-Location).Path
$node='C:\Program Files\nodejs\node.exe'
$receipt=Get-Content -LiteralPath evidence/native-windows-agent-cycle-build-result.json -Raw -Encoding UTF8 | ConvertFrom-Json
if ($receipt.exitCode -ne 0) {throw 'Build did not pass'}
$manifest=Get-Content -LiteralPath artifacts/win32-x64/manifest.json -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.mangoVersion -ne '0.1.2' -or $manifest.mangoCommit -ne $receipt.sourceCommit) {throw 'Wrong build provenance'}
foreach ($package in $manifest.packages) {
    $file=Join-Path $root ('artifacts/win32-x64/'+$package.file)
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower() -ne $package.sha256) {throw 'Package checksum mismatch'}
}
$portable=[IO.Path]::GetFullPath((Join-Path $root '.runtime/portable-agent-cycle-20261202'))
$installed=[IO.Path]::GetFullPath((Join-Path $root '.runtime/installed-agent-cycle-20261202'))
foreach ($target in @($portable,$installed)) {
    if (-not [IO.Path]::GetFullPath($target).StartsWith($root+'\.runtime\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Unexpected test destination'}
    if (Test-Path -LiteralPath $target) {throw ('Destination already exists: '+$target)}
}
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{618DE8DB-161D-4AF9-89AD-5080FBD40F41}_is1'
if (Test-Path -LiteralPath $registry) {throw 'An existing Mango installation is registered; isolated test must not overwrite it'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=Join-Path $root 'artifacts/win32-x64/Mango-IDE-win32-x64.zip'
$archive=[IO.Compression.ZipFile]::OpenRead($zip)
try {
    $names=@($archive.Entries | ForEach-Object {$_.FullName.Replace('\','/')})
    if ($names -notcontains 'Mango IDE.exe' -or $names -notcontains 'data/' -or @($names | Where-Object {$_ -like 'data/*' -and $_ -ne 'data/'}).Count -gt 0) {throw 'Portable archive structure invalid'}
    foreach ($entry in $names) {
        $resolved=[IO.Path]::GetFullPath((Join-Path $portable $entry))
        if (-not $resolved.StartsWith($portable+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Unsafe archive entry'}
    }
    @{timestamp=[DateTime]::UtcNow.ToString('o');emptyPortableData=$true;entryCount=$names.Count;sha256=(Get-FileHash -LiteralPath $zip).Hash.ToLower()} | ConvertTo-Json | Set-Content -LiteralPath evidence/windows-agent-cycle-archive.json -Encoding UTF8
} finally {$archive.Dispose()}
[IO.Compression.ZipFile]::ExtractToDirectory($zip,$portable)
& $node scripts/check-package-components.cjs --app $portable --out evidence/package-components-agent-cycle-portable-20261202.json --audit evidence/upstream-production-audit-remediated-20261202.json
if ($LASTEXITCODE -ne 0) {throw 'Portable component gate failed'}
& $node scripts/check-packaged-dependency-audit.cjs --app $portable --audit evidence/upstream-production-audit-remediated-20261202.json --out evidence/dependency-audit-agent-cycle-portable.json
if ($LASTEXITCODE -ne 0) {throw 'Portable dependency audit failed'}
& ./scripts/test-windows-package.ps1 -Binary (Join-Path $portable 'Mango IDE.exe') -Runs 3 -WithoutHostNode
& ./scripts/test-windows-ai.ps1 -Binary (Join-Path $portable 'Mango IDE.exe') -WithoutHostNode
$installer=Join-Path $root 'artifacts/win32-x64/Mango-IDESetup.exe'
$installArgs=@('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/NOICONS',('/DIR="'+$installed+'"'),'/MERGETASKS="!desktopicon,!quicklaunchicon,!addcontextmenufiles,!addcontextmenufolders,!associatewithfiles,!addtopath,!runcode"',('/LOG="'+$root+'\evidence\windows-agent-cycle-install.log"'))
$p=Start-Process -FilePath $installer -ArgumentList $installArgs -WindowStyle Hidden -PassThru
$null=$p.Handle
$p.WaitForExit()
@{timestamp=[DateTime]::UtcNow.ToString('o');exitCode=$p.ExitCode;directory=$installed;signature=(Get-AuthenticodeSignature -LiteralPath $installer).Status.ToString();installerSha256=(Get-FileHash -LiteralPath $installer).Hash.ToLower()} | ConvertTo-Json | Set-Content -LiteralPath evidence/windows-agent-cycle-install.json -Encoding UTF8
if ($p.ExitCode -ne 0) {throw 'Installer failed'}
& $node scripts/check-package-components.cjs --app $installed --out evidence/package-components-agent-cycle-installed-20261202.json
if ($LASTEXITCODE -ne 0) {throw 'Installed component gate failed'}
& $node scripts/check-packaged-dependency-audit.cjs --app $installed --audit evidence/upstream-production-audit-remediated-20261202.json --out evidence/dependency-audit-agent-cycle-installed.json
if ($LASTEXITCODE -ne 0) {throw 'Installed dependency audit failed'}
& ./scripts/test-windows-package.ps1 -Binary (Join-Path $installed 'Mango IDE.exe') -Runs 3 -WithoutHostNode
& ./scripts/test-windows-ai.ps1 -Binary (Join-Path $installed 'Mango IDE.exe') -WithoutHostNode
$registered=(Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\')
if ($registered -ne $installed.TrimEnd('\')) {throw 'Uninstall registry does not identify isolated test installation'}
$summary=Get-ChildItem -LiteralPath evidence -Directory -Filter 'package-smoke-*' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$run=Get-Content -LiteralPath (Join-Path $summary.FullName 'run-1.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$work=Join-Path $root ('.runtime/'+$summary.Name)
$sample=Join-Path $work 'project-1/sample.py'
$sampleHash=(Get-FileHash -LiteralPath $sample).Hash
$profile=Join-Path $work 'profile-1'
$uninstaller=Join-Path $installed 'unins000.exe'
$p=Start-Process -FilePath $uninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/LOG="'+$root+'\evidence\windows-agent-cycle-uninstall.log"') -WindowStyle Hidden -PassThru
$null=$p.Handle
$p.WaitForExit()
$removed=-not (Test-Path -LiteralPath (Join-Path $installed 'Mango IDE.exe'))
$retained=(Get-FileHash -LiteralPath $sample).Hash -eq $sampleHash
$profileRetained=Test-Path -LiteralPath $profile
$registryRemoved=-not (Test-Path -LiteralPath $registry)
@{timestamp=[DateTime]::UtcNow.ToString('o');exitCode=$p.ExitCode;testInstallationRemoved=$removed;testProjectRetained=$retained;isolatedProfileRetained=$profileRetained;testRegistrationRemoved=$registryRemoved} | ConvertTo-Json | Set-Content -LiteralPath evidence/windows-agent-cycle-uninstall.json -Encoding UTF8
if ($p.ExitCode -ne 0 -or -not $removed -or -not $retained -or -not $profileRetained -or -not $registryRemoved) {throw 'Uninstall preservation check failed'}
Write-Output 'PASS: ZIP and EXE each passed three native launches, component checks, isolated install/uninstall.'

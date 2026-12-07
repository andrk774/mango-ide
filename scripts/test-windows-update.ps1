param(
    [string]$OldPackages=(Join-Path $PSScriptRoot '..\artifacts\archive\windows-0.1.1-before-agent-cycle'),
    [string]$NewPackages=(Join-Path $PSScriptRoot '..\artifacts\win32-x64'),
    [ValidateSet('ZIP','EXE')][string[]]$Formats=@('ZIP','EXE')
)
$ErrorActionPreference='Stop'
$projectRoot=[IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent))
$oldRoot=(Resolve-Path -LiteralPath $OldPackages).Path
$newRoot=(Resolve-Path -LiteralPath $NewPackages).Path
$oldManifest=Get-Content -LiteralPath (Join-Path $oldRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$newManifest=Get-Content -LiteralPath (Join-Path $newRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($oldManifest.mangoVersion -notmatch '^\d+\.\d+\.\d+$' -or $newManifest.mangoVersion -notmatch '^\d+\.\d+\.\d+$' -or [version]$newManifest.mangoVersion -le [version]$oldManifest.mangoVersion) {throw 'Expected a strictly newer version in the new package manifest'}
foreach($item in @(@{root=$oldRoot;manifest=$oldManifest},@{root=$newRoot;manifest=$newManifest})) {
    foreach($name in @('Mango-IDESetup.exe','Mango-IDE-win32-x64.zip')) {
        $entry=@($item.manifest.packages | Where-Object {$_.file -eq $name})
        if ($entry.Count -ne 1) {throw 'Package manifest entry missing or ambiguous'}
        if ((Get-FileHash -LiteralPath (Join-Path $item.root $name) -Algorithm SHA256).Hash.ToLower() -ne $entry[0].sha256) {throw 'Package checksum mismatch'}
    }
}
$runId='windows-update-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=[IO.Path]::GetFullPath((Join-Path $projectRoot ('.runtime\'+$runId)))
$evidence=Join-Path $projectRoot ('evidence\'+$runId)
if(Test-Path -LiteralPath $work){throw 'Unique update-test directory already exists'}
New-Item -ItemType Directory -Path $work,$evidence -Force | Out-Null
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{618DE8DB-161D-4AF9-89AD-5080FBD40F41}_is1'
if($Formats -contains 'EXE' -and (Test-Path -LiteralPath $registry)){throw 'Existing Mango installation is registered; serialize isolated tests and do not overwrite user installs'}
$utf8=New-Object System.Text.UTF8Encoding($false)
$marker=[Guid]::NewGuid().ToString('N')
$summary=[ordered]@{runId=$runId;startedAt=[DateTime]::UtcNow.ToString('o');oldVersion=$oldManifest.mangoVersion;newVersion=$newManifest.mangoVersion;oldSourceCommit=$oldManifest.mangoCommit;newSourceCommit=$newManifest.mangoCommit;oldPackages=$oldManifest.packages;newPackages=$newManifest.packages;apiRequests=0;signed=$false;requestedFormats=$Formats;formats=@();status='RUNNING';scope='Isolated real EXE in-place update and portable ZIP application replacement with preserved data. Normally installed probe extension; no development/test host flags. Synthetic vault/budget metadata only.'}
function Save-Summary { $summary | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8 }
function Assert-WorkPath([string]$candidate) {
    $absolute=[IO.Path]::GetFullPath($candidate)
    if(-not $absolute.StartsWith($work+'\',[StringComparison]::OrdinalIgnoreCase)){throw ('Unexpected path outside isolated update workspace: '+$absolute)}
    $existing=$absolute
    while($existing.StartsWith($work+'\',[StringComparison]::OrdinalIgnoreCase)) {
        if(Test-Path -LiteralPath $existing){if((Get-Item -LiteralPath $existing -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse points are not allowed in update-test targets'}}
        $existing=Split-Path $existing -Parent
    }
    return $absolute
}
function Assert-Closed([string]$target) {
    $absolute=Assert-WorkPath $target
    for($i=0;$i -lt 30;$i++) {
        $active=@(Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($absolute+'\',[StringComparison]::OrdinalIgnoreCase)})
        if(-not $active.Count){return}
        Start-Sleep -Milliseconds 100
    }
    throw 'The isolated application still has active processes; do not replace its files'
}
function Extract-Package([string]$zip,[string]$destination) {
    $destination=Assert-WorkPath $destination
    if(Test-Path -LiteralPath $destination){throw 'Archive destination must be new'}
    $archive=[IO.Compression.ZipFile]::OpenRead($zip)
    try {
        foreach($entry in $archive.Entries) {
            $resolved=[IO.Path]::GetFullPath((Join-Path $destination $entry.FullName))
            if(-not $resolved.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Archive entry escapes destination'}
        }
    }finally{$archive.Dispose()}
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$destination)
}
function Prepare-Probe([string]$directory) {
    $directory=Assert-WorkPath $directory
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $manifest=@{name='mango-update-probe';publisher='mango-test';displayName='Mango Isolated Update Verification';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'}
    [IO.File]::WriteAllText((Join-Path $directory 'package.json'),($manifest | ConvertTo-Json -Depth 4),$utf8)
    $source="exports.activate=async context=>{const api=require('vscode');try{await require(process.env.MANGO_UPDATE_SCRIPT).run(context,api);}catch(e){console.error('Update probe failed before evidence: '+e.message);}finally{setTimeout(()=>api.commands.executeCommand('workbench.action.quit'),1000);}};"
    [IO.File]::WriteAllText((Join-Path $directory 'extension.js'),$source,$utf8)
}
function Run-Probe([string]$binary,[string]$format,[string]$phase,[string]$formatRoot) {
    $formatRoot=Assert-WorkPath $formatRoot
    $project=Join-Path $formatRoot 'project'
    $applicationDirectory=Split-Path $binary -Parent
    $extensionRoot=if(Test-Path -LiteralPath (Join-Path $applicationDirectory 'data')){Join-Path $applicationDirectory 'data\extensions'}else{Join-Path $formatRoot 'extensions'}
    $extensionRoot=Assert-WorkPath $extensionRoot
    $probe=Join-Path $extensionRoot 'mango-test.mango-update-probe-0.0.1'
    $profile=Join-Path $formatRoot 'profile'
    New-Item -ItemType Directory -Path $project -Force | Out-Null
    Prepare-Probe $probe
    $reportPath=Join-Path $evidence ($format+'-'+$phase+'.json')
    $saved=@{}
    Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -like 'MANGO_UPDATE_*' -or $_.Name -eq 'MANGO_TEST_OPENAI_KEY'} | ForEach-Object {$saved[$_.Name]=$_.Value}
    foreach($name in @('MANGO_UPDATE_SCRIPT','MANGO_UPDATE_PHASE','MANGO_UPDATE_MARKER','MANGO_UPDATE_REPORT','MANGO_UPDATE_VERSION','MANGO_UPDATE_SEED_REPORT')) {if(-not $saved.ContainsKey($name)){$saved[$name]=$null}}
    try {
        foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
        $env:MANGO_UPDATE_SCRIPT=Join-Path $PSScriptRoot 'native-update-smoke.cjs'
        $env:MANGO_UPDATE_PHASE=$phase
        $env:MANGO_UPDATE_MARKER=$marker
        $env:MANGO_UPDATE_REPORT=$reportPath
        $env:MANGO_UPDATE_VERSION=if($phase -eq 'seed'){$oldManifest.mangoVersion}else{$newManifest.mangoVersion}
        $env:MANGO_UPDATE_SEED_REPORT=Join-Path $evidence ($format+'-seed.json')
        $arguments=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust',('--user-data-dir="'+$profile+'"'),('--extensions-dir="'+$extensionRoot+'"'),('"'+$project+'"'))
        $p=Start-Process -FilePath $binary -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence ($format+'-'+$phase+'-stdout.log')) -RedirectStandardError (Join-Path $evidence ($format+'-'+$phase+'-stderr.log'))
        $null=$p.Handle
    }finally{foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
    if(-not $p.WaitForExit(90000)){throw ('Update probe did not quit normally; inspect isolated PID '+$p.Id+' before any file replacement')}
    if(-not (Test-Path -LiteralPath $reportPath)){throw ('Update probe report missing: '+$reportPath)}
    $report=Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if($p.ExitCode -ne 0 -or $report.status -ne 'PASS'){throw ('Native update phase failed: '+$format+' '+$phase+'; '+$report.error)}
    $null=Assert-WorkPath $report.userDirectory
    $key='MANGO_UPDATE_SECRET_'+$marker
    $scanned=0
    foreach($file in Get-ChildItem -LiteralPath (Split-Path $report.userDirectory -Parent) -Recurse -File) {
        $contents=[IO.File]::ReadAllBytes($file.FullName)
        if([Text.Encoding]::ASCII.GetString($contents).Contains($key)){throw 'Synthetic vault marker appeared in plaintext profile data'}
        $scanned++
    }
    @{format=$format;phase=$phase;filesScanned=$scanned;plaintextMarkerFound=$false;exitCode=$p.ExitCode} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence ($format+'-'+$phase+'-profile-scan.json')) -Encoding UTF8
    return $report
}
function Install-Package([string]$installer,[string]$destination,[string]$label) {
    $destination=Assert-WorkPath $destination
    if(Test-Path -LiteralPath $registry){$registered=(Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\');if($registered -ne $destination.TrimEnd('\')){throw 'Mango registry belongs to a different installation'}}
    $arguments=@('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/NOICONS',('/DIR="'+$destination+'"'),'/MERGETASKS="!desktopicon,!quicklaunchicon,!addcontextmenufiles,!addcontextmenufolders,!associatewithfiles,!addtopath,!runcode"',('/LOG="'+(Join-Path $evidence ($label+'-install.log'))+'"'))
    $p=Start-Process -FilePath $installer -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $null=$p.Handle
    if(-not $p.WaitForExit(180000)){throw 'Isolated installer exceeded three minutes'}
    if($p.ExitCode -ne 0){throw ('Installer failed: '+$label)}
    if((Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\') -ne $destination.TrimEnd('\')){throw 'Installer did not register the requested isolated directory'}
}
Save-Summary
Copy-Item -LiteralPath (Join-Path $oldRoot 'manifest.json') -Destination (Join-Path $evidence 'old-manifest.json')
Copy-Item -LiteralPath (Join-Path $newRoot 'manifest.json') -Destination (Join-Path $evidence 'new-manifest.json')
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
    if($Formats -contains 'ZIP') {
    $portableRoot=Join-Path $work 'zip'
    New-Item -ItemType Directory -Path $portableRoot -Force | Out-Null
    $portable=Join-Path $portableRoot 'app'
    Extract-Package (Join-Path $oldRoot 'Mango-IDE-win32-x64.zip') $portable
    $seed=Run-Probe (Join-Path $portable 'Mango IDE.exe') 'zip' 'seed' $portableRoot
    Assert-Closed $portable
    $next=Join-Path $portableRoot 'next-app'
    Extract-Package (Join-Path $newRoot 'Mango-IDE-win32-x64.zip') $next
    $oldData=Assert-WorkPath (Join-Path $portable 'data')
    $newData=Assert-WorkPath (Join-Path $next 'data')
    if(-not (Test-Path -LiteralPath $oldData)){throw 'Portable seed data missing'}
    if((Get-ChildItem -LiteralPath $newData -Force).Count -ne 0){throw 'New portable package contains unexpected profile data'}
    # Both absolute paths were checked inside this unique test workspace above.
    Remove-Item -LiteralPath $newData
    Move-Item -LiteralPath $oldData -Destination $newData
    $oldApp=Assert-WorkPath (Join-Path $portableRoot 'old-app-without-profile')
    $portable=Assert-WorkPath $portable
    $next=Assert-WorkPath $next
    Move-Item -LiteralPath $portable -Destination $oldApp
    Move-Item -LiteralPath $next -Destination $portable
    $verified=Run-Probe (Join-Path $portable 'Mango IDE.exe') 'zip' 'verify' $portableRoot
    Assert-Closed $portable
    $summary.formats+=@{format='ZIP';status='PASS';seedReport='zip-seed.json';verifyReport='zip-verify.json';portableDataPreserved=$true;oldApplicationRetained=$true}
    Save-Summary
    }
    if($Formats -contains 'EXE') {
    $exeRoot=Join-Path $work 'exe'
    New-Item -ItemType Directory -Path $exeRoot -Force | Out-Null
    $installed=Join-Path $exeRoot 'installed'
    Install-Package (Join-Path $oldRoot 'Mango-IDESetup.exe') $installed 'exe-old'
    $seed=Run-Probe (Join-Path $installed 'Mango IDE.exe') 'exe' 'seed' $exeRoot
    Assert-Closed $installed
    Install-Package (Join-Path $newRoot 'Mango-IDESetup.exe') $installed 'exe-new'
    $verified=Run-Probe (Join-Path $installed 'Mango IDE.exe') 'exe' 'verify' $exeRoot
    Assert-Closed $installed
    $preserved=@{}
    foreach($property in $verified.preservedPaths.PSObject.Properties){$file=Assert-WorkPath $property.Value;$preserved[$property.Name]=@{path=$file;sha256=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower()}}
    if((Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\') -ne $installed.TrimEnd('\')){throw 'Uninstall target registration changed'}
    $uninstaller=Assert-WorkPath (Join-Path $installed 'unins000.exe')
    $p=Start-Process -FilePath $uninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/LOG="'+(Join-Path $evidence 'exe-uninstall.log')+'"') -WindowStyle Hidden -PassThru
    $null=$p.Handle
    if(-not $p.WaitForExit(60000)){throw 'Isolated uninstall did not finish'}
    if($p.ExitCode -ne 0 -or (Test-Path -LiteralPath (Join-Path $installed 'Mango IDE.exe')) -or (Test-Path -LiteralPath $registry)){throw 'Isolated uninstall failed'}
    foreach($item in $preserved.Values){if((Get-FileHash -LiteralPath $item.path -Algorithm SHA256).Hash.ToLower() -ne $item.sha256){throw 'Uninstall changed preserved project/profile data'}}
    @{exitCode=$p.ExitCode;installationRemoved=$true;registrationRemoved=$true;preserved=$preserved} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $evidence 'exe-uninstall.json') -Encoding UTF8
    $summary.formats+=@{format='EXE';status='PASS';seedReport='exe-seed.json';verifyReport='exe-verify.json';uninstallReport='exe-uninstall.json';profileAndProjectPreserved=$true}
    }
    $summary.status='PASS'
}catch{
    $summary.status='FAIL';$summary.error=$_.Exception.Message
    throw
}finally{$summary.completedAt=[DateTime]::UtcNow.ToString('o');Save-Summary}
Write-Output ('PASS: '+$evidence)

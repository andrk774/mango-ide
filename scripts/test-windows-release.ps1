param([Parameter(Mandatory=$true)][string]$Packages,[switch]$RunOpenAI,[string]$ResumeFrom='')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$packagesRoot=(Resolve-Path -LiteralPath $Packages).Path
$manifest=Get-Content -LiteralPath (Join-Path $packagesRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach($item in $manifest.packages){if((Get-FileHash -LiteralPath (Join-Path $packagesRoot $item.file) -Algorithm SHA256).Hash.ToLower() -ne $item.sha256){throw 'Package checksum mismatch'}}
$runId='windows-release-'+$manifest.mangoVersion+'-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$portable=Join-Path $work 'portable'
$installed=Join-Path $work 'installed'
$zip=Join-Path $packagesRoot 'Mango-IDE-win32-x64.zip'
$installer=Join-Path $packagesRoot 'Mango-IDESetup.exe'
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{618DE8DB-161D-4AF9-89AD-5080FBD40F41}_is1'
if(Test-Path -LiteralPath $registry){throw 'Existing Mango installation: serialize isolated package tests'}
New-Item -ItemType Directory -Path $work,$evidence -Force | Out-Null
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-release.ps1')
Copy-Item -LiteralPath (Join-Path $packagesRoot 'manifest.json') -Destination (Join-Path $evidence 'manifest.json')
$summary=[ordered]@{status='RUNNING';version=$manifest.mangoVersion;sourceCommit=$manifest.mangoCommit;startedAt=[DateTime]::UtcNow.ToString('o');packages=$manifest.packages;openAIRequested=[bool]$RunOpenAI;steps=@()}
$previousSummary=$null
if($ResumeFrom){
 $resumePath=(Resolve-Path -LiteralPath $ResumeFrom).Path
 if(-not $resumePath.StartsWith((Join-Path $root 'evidence\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Resume evidence must be local to this project'}
 $previousSummary=Get-Content -LiteralPath $resumePath -Raw -Encoding UTF8 | ConvertFrom-Json
 if($previousSummary.sourceCommit -ne $manifest.mangoCommit -or $previousSummary.version -ne $manifest.mangoVersion){throw 'Resume source/version differs'}
 if(($previousSummary.packages | ConvertTo-Json -Compress) -ne ($manifest.packages | ConvertTo-Json -Compress)){throw 'Resume package hashes differ'}
 $summary.resume=@{path=$resumePath;sha256=(Get-FileHash -LiteralPath $resumePath).Hash.ToLower();scope='Reuse only completed PASS steps for byte-identical packages; failed and missing steps execute again'}
}
function Save-Summary {$summary | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8}
function Check([string]$name,[scriptblock]$action){
 if($previousSummary){
  $completed=@($previousSummary.steps | Where-Object {$_.name -eq $name -and $_.status -eq 'PASS'})
  if($completed.Count -eq 1){
   foreach($report in $completed[0].reports){if(-not(Test-Path -LiteralPath (Join-Path $root ('evidence\'+$report)))){throw 'Missing referenced resume evidence'}}
   $step=$completed[0] | ConvertTo-Json -Depth 12 | ConvertFrom-Json
   $step | Add-Member -NotePropertyName reusedFrom -NotePropertyValue $summary.resume.path
   $summary.steps+=$step;Save-Summary;Write-Output ('REUSED verified artifact step: '+$name);return
  }
 }
 $before=@(Get-ChildItem -LiteralPath (Join-Path $root 'evidence') -Directory | Select-Object -ExpandProperty Name)
 $started=[DateTime]::UtcNow.ToString('o')
 $failure=$null
 try { & $action } catch { $failure=$_ }
 $new=@(Get-ChildItem -LiteralPath (Join-Path $root 'evidence') -Directory | Where-Object {$_.Name -notin $before} | Select-Object -ExpandProperty Name)
 $step=@{name=$name;status=$(if($failure){'FAIL'}else{'PASS'});startedAt=$started;completedAt=[DateTime]::UtcNow.ToString('o');reports=$new}
 if($failure){$step.error=$failure.Exception.Message}
 $summary.steps+=$step;Save-Summary
 if($failure){throw $failure}
}
Save-Summary
$testedCoreReports=@()
Push-Location $root
try{
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$portable)
 foreach($format in @('ZIP','EXE')){
  if($format -eq 'EXE'){
   $p=Start-Process -FilePath $installer -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/NOICONS',('/DIR="'+$installed+'"'),'/MERGETASKS="!desktopicon,!quicklaunchicon,!addcontextmenufiles,!addcontextmenufolders,!associatewithfiles,!addtopath,!runcode"',('/LOG="'+(Join-Path $evidence 'install.log')+'"') -WindowStyle Hidden -PassThru
   $null=$p.Handle;$p.WaitForExit();if($p.ExitCode -ne 0){throw 'Installer failed'}
  }
  $app=if($format -eq 'ZIP'){$portable}else{$installed};$binary=Join-Path $app 'Mango IDE.exe'
  Check ($format+' components and audit') {& node scripts/check-package-components.cjs --app $app --out (Join-Path $evidence ($format+'-components.json'));if($LASTEXITCODE -ne 0){throw 'Component inventory failed'};& node scripts/check-packaged-dependency-audit.cjs --app $app --audit evidence/upstream-production-audit-remediated-20261202.json --out (Join-Path $evidence ($format+'-dependencies.json'));if($LASTEXITCODE -ne 0){throw 'Packaged dependency audit failed'}}
  if($format -eq 'ZIP'){
   Check 'ZIP packaged core and limits' {
    $previousApp=$env:MANGO_RESILIENCE_APP
    try{$env:MANGO_RESILIENCE_APP=$app;foreach($script in @('scripts/test-resilience-core.cjs','scripts/test-resilience-limits.cjs')){& node $script;if($LASTEXITCODE -ne 0){throw ('Packaged core acceptance failed: '+$script)}}}
    finally{$env:MANGO_RESILIENCE_APP=$previousApp}
   }
   $testedCoreReports=@($summary.steps[-1].reports | Where-Object {$_ -like 'resilience-core-*' -or $_ -like 'resilience-limits-*'} | ForEach-Object {Join-Path $root ('evidence/'+$_+'/report.json')})
   if($testedCoreReports.Count -ne 2){throw 'Expected both final core reports'}
  }else{
   Check 'EXE identity with tested ZIP core and policy' {foreach($reference in $testedCoreReports){$name=Split-Path (Split-Path $reference -Parent) -Leaf;& node scripts/check-tested-core-identity.cjs --app $app --reference-report $reference --out (Join-Path $evidence ('EXE-'+$name+'-identity.json'));if($LASTEXITCODE -ne 0){throw 'Installed payload differs from tested core'}}}
  }
  Check ($format+' startup') {& ./scripts/test-windows-package.ps1 -Binary $binary -Runs 3 -WithoutHostNode}
  Check ($format+' files') {& ./scripts/test-windows-files.ps1 -Binary $binary -Format $format}
  Check ($format+' partial apply crash') {& ./scripts/test-windows-file-crash.ps1 -Binary $binary -Format $format}
  if($format -eq 'ZIP'){
   Check 'ZIP storage and crashes' {& ./scripts/test-windows-resilience.ps1 -Archive $zip}
   Check 'ZIP rendering keys and load error' {& ./scripts/test-windows-panel.ps1 -Archive $zip -FaultInjection}
   Check 'ZIP unsent draft survives 20 hide/show cycles' {& ./scripts/test-windows-tab-cycles.ps1 -Archive $zip}
  }else{
   Check 'EXE storage and crashes' {& ./scripts/test-windows-resilience.ps1 -Binary $binary}
   Check 'EXE rendering and keys' {& ./scripts/test-windows-panel.ps1 -Archive $zip -InstalledBinary $binary}
  }
  if($RunOpenAI){Check ($format+' live OpenAI') {& ./scripts/test-windows-ai.ps1 -Binary $binary -WithoutHostNode}}
 }
 Check 'ZIP observed network' {& ./scripts/test-windows-network.ps1 -Archive $zip}
 $summary.status='PASS'
}catch{$summary.status='FAIL';$summary.error=$_.Exception.Message;throw}
finally{
 if(Test-Path -LiteralPath $registry){
  $registered=(Get-ItemProperty -LiteralPath $registry).InstallLocation.TrimEnd('\')
  $expected=[IO.Path]::GetFullPath($installed).TrimEnd('\')
  if($registered -ne $expected -or -not $expected.StartsWith((Join-Path $root '.runtime\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Registry target differs; uninstall not attempted'}
  $p=Start-Process -FilePath (Join-Path $installed 'unins000.exe') -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/LOG="'+(Join-Path $evidence 'uninstall.log')+'"') -WindowStyle Hidden -PassThru
  $null=$p.Handle;$p.WaitForExit();$summary.uninstall=@{exitCode=$p.ExitCode;removed=(-not(Test-Path -LiteralPath (Join-Path $installed 'Mango IDE.exe')));registryRemoved=(-not(Test-Path -LiteralPath $registry))}
  if($p.ExitCode -ne 0 -or -not $summary.uninstall.removed -or -not $summary.uninstall.registryRemoved){$summary.status='FAIL';$summary.error='Uninstall failed'}
 }
 $summary.completedAt=[DateTime]::UtcNow.ToString('o');Save-Summary;Pop-Location
}
if($summary.status -ne 'PASS'){throw 'Final package verification did not pass'}
Write-Output ('PASS: '+$evidence)

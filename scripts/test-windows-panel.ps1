param([switch]$DevelopmentOverlay,[switch]$FaultInjection,[string]$InstalledBinary,[string]$Archive)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$runId='windows-panel-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$evidence=Join-Path $root ('evidence\'+$runId)
$app=Join-Path $work 'app'
$probe=Join-Path $app 'data\extensions\mango-test.panel-observer-0.0.1'
$project=Join-Path $work 'project'
New-Item -ItemType Directory -Path $app,$project,$evidence -Force | Out-Null
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $evidence 'test-windows-panel.ps1')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'capture-native-panel.cjs') -Destination (Join-Path $evidence 'capture-native-panel.cjs')
$expected=$null
if(-not $InstalledBinary){
if(-not $Archive){$Archive=Join-Path $root 'artifacts\win32-x64\Mango-IDE-win32-x64.zip'}
$archive=(Resolve-Path -LiteralPath $Archive).Path
$manifest=Get-Content -LiteralPath (Join-Path (Split-Path $archive -Parent) 'manifest.json') -Raw | ConvertFrom-Json
$expected=($manifest.packages | Where-Object {$_.file -eq 'Mango-IDE-win32-x64.zip'}).sha256
if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower() -ne $expected){throw 'ZIP hash mismatch'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$app)
}
if($InstalledBinary){
 if($DevelopmentOverlay -or $FaultInjection){throw 'Installed package is observed without source overlays or asset mutation'}
 $binaryPath=(Resolve-Path -LiteralPath $InstalledBinary).Path
 if([IO.Path]::GetFileName($binaryPath) -ne 'Mango IDE.exe'){throw 'Expected Mango executable'}
 $probe=Join-Path $work 'extensions\mango-test.panel-observer-0.0.1'
}else{$binaryPath=Join-Path $app 'Mango IDE.exe'}
if($DevelopmentOverlay){
 $overlayFiles=@(Get-ChildItem -LiteralPath (Join-Path $root 'extensions/mango') -Filter '*.js' -File | Select-Object -ExpandProperty Name)+@('media/panel.js')
 foreach($relative in $overlayFiles){Copy-Item -LiteralPath (Join-Path $root ('extensions/mango/'+$relative)) -Destination (Join-Path $app ('resources/app/extensions/mango/'+$relative))}
}
New-Item -ItemType Directory -Path $probe -Force | Out-Null
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $project 'keyboard-Юникод.txt'),"original`n",$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'package.json'),(@{name='panel-observer';publisher='mango-test';version='0.0.1';engines=@{vscode='^1.100.0'};activationEvents=@('*');main='extension.js'} | ConvertTo-Json),$utf8)
[IO.File]::WriteAllText((Join-Path $probe 'extension.js'),"exports.activate=async()=>{const api=require('vscode'),fs=require('node:fs');await api.commands.executeCommand('mango.open');fs.writeFileSync(process.env.MANGO_PANEL_WORK+'/ready.json',JSON.stringify({ready:true}));const timer=setInterval(()=>{if(fs.existsSync(process.env.MANGO_PANEL_WORK+'/stop')){clearInterval(timer);api.commands.executeCommand('workbench.action.quit');}},200);};",$utf8)
$phases=@('initial','restart');if($FaultInjection){$phases+='asset-error'}
foreach($phase in $phases){
 if($phase -eq 'asset-error'){ $asset=Join-Path $app 'resources/app/extensions/mango/media/panel.js';Move-Item -LiteralPath $asset -Destination ($asset+'.probe-disabled') }
 foreach($marker in @('ready.json','stop')){ $markerPath=Join-Path $work $marker; if(Test-Path -LiteralPath $markerPath){Remove-Item -LiteralPath $markerPath} }
 $saved=@{}
 Get-ChildItem Env: | Where-Object {$_.Name -like 'VSCODE_*' -or $_.Name -eq 'ELECTRON_RUN_AS_NODE' -or $_.Name -eq 'MANGO_PANEL_WORK'} | ForEach-Object {$saved[$_.Name]=$_.Value}
 try{
  foreach($name in @($saved.Keys)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  $env:MANGO_PANEL_WORK=$work
  $args=@('--new-window','--skip-welcome','--skip-release-notes','--disable-workspace-trust','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',('"'+$project+'"'))
  if($InstalledBinary){$args+=@(('--user-data-dir="'+(Join-Path $work 'profile')+'"'),('--extensions-dir="'+(Join-Path $work 'extensions')+'"'))}
  $process=Start-Process -FilePath $binaryPath -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $work 'stdout.log') -RedirectStandardError (Join-Path $work 'stderr.log')
  $null=$process.Handle
 }finally{[Environment]::SetEnvironmentVariable('MANGO_PANEL_WORK',$null,'Process');foreach($item in $saved.GetEnumerator()){[Environment]::SetEnvironmentVariable($item.Key,$item.Value,'Process')}}
 & node (Join-Path $PSScriptRoot 'capture-native-panel.cjs') $work $evidence $phase
 $captureExit=$LASTEXITCODE
 if($phase -eq 'asset-error' -and $captureExit -eq 0){& node (Join-Path $PSScriptRoot 'capture-native-panel.cjs') $work $evidence 'recovered';$captureExit=$LASTEXITCODE}
 if(-not $process.WaitForExit(30000)){throw ('Panel probe remains running: '+$process.Id)}
 Copy-Item -LiteralPath (Join-Path $work 'stdout.log') -Destination (Join-Path $evidence ($phase+'-stdout.log'))
 if($captureExit -ne 0 -or $process.ExitCode -ne 0){throw ('Panel observation failed: '+$phase)}
}
@{status='PASS';zipSha256=$expected;binary=$binaryPath;format=$(if($InstalledBinary){'EXE'}else{'ZIP'});developmentOverlay=[bool]$DevelopmentOverlay;faultInjection=[bool]$FaultInjection;phases=$phases;paidRequests=0;scope='Actual panel rendering, fresh profile/restart; optional explicit asset fault and retry. Development overlay is not final package acceptance; no claims about all GPU/renderer failures'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'summary.json') -Encoding UTF8
Write-Output ('PASS panel: '+$evidence)

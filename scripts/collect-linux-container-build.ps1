param([Parameter(Mandatory=$true)][ValidatePattern('^linux-(container-build|package-resume)-[0-9]{8}-[0-9]{6}$')][string]$RunId)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$docker=Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
$evidence=Join-Path $root ('evidence\'+$RunId)
$reportPath=Join-Path $evidence 'report.json'
$report=Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
$inspection=& $docker inspect $RunId | ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Cannot inspect isolated build container'}
$state=$inspection[0].State
if($state.Running){Write-Output ('RUNNING: '+$RunId);exit 0}
$logProcess=Start-Process -FilePath $docker -ArgumentList 'logs',$RunId -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $evidence 'build-stdout.log') -RedirectStandardError (Join-Path $evidence 'build-stderr.log')
if($logProcess.ExitCode -ne 0){throw 'Cannot collect build logs'}
$report | Add-Member -NotePropertyName completedAt -NotePropertyValue $state.FinishedAt -Force
$report | Add-Member -NotePropertyName exitCode -NotePropertyValue $state.ExitCode -Force
$report | Add-Member -NotePropertyName oomKilled -NotePropertyValue $state.OOMKilled -Force
$report.status=if($state.ExitCode -eq 0){'PASS_BUILD'}else{'FAIL'}
if($state.ExitCode -eq 0){
 $output=Join-Path $root ('artifacts\linux-x64\'+$RunId)
 New-Item -ItemType Directory -Path $output -Force | Out-Null
 $sourceDirectory=if($report.sourceDirectory){$report.sourceDirectory}else{'source'}
 & $docker cp ($RunId+':/work/mango-build/'+$sourceDirectory+'/artifacts/linux-x64/.') $output
 if($LASTEXITCODE -ne 0){throw 'Missing Linux package output'}
 $manifestPath=Join-Path $output 'manifest.json'
 $manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
 if($manifest.platform -ne 'linux' -or $manifest.arch -ne 'x64' -or $manifest.mangoCommit -ne $report.sourceCommit){throw 'Linux package provenance mismatch'}
 foreach($package in $manifest.packages){if((Get-FileHash -LiteralPath (Join-Path $output $package.file) -Algorithm SHA256).Hash.ToLower() -ne $package.sha256){throw 'Linux package checksum mismatch'}}
 if(-not ($manifest.packages.file -match '\.deb$') -or -not ($manifest.packages.file -match '\.tar\.gz$')){throw 'Required Linux package format missing'}
 Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $evidence 'manifest.json')
 if($manifest.mangoVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$'){throw 'Unexpected package version'}
 & $docker cp ($RunId+':/work/mango-build/'+$sourceDirectory+'/evidence/package-components-'+$manifest.mangoVersion+'-current.json') (Join-Path $evidence 'package-components.json')
 if($LASTEXITCODE -ne 0){throw 'Missing packaged component inventory'}
 $report | Add-Member -NotePropertyName output -NotePropertyValue $output -Force
 $report | Add-Member -NotePropertyName packages -NotePropertyValue $manifest.packages -Force
}
$report | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $reportPath -Encoding UTF8
Write-Output ($report.status+': '+$RunId+' exit='+$state.ExitCode)
if($state.ExitCode -ne 0){exit 1}

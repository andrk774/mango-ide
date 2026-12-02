param([string]$Commit='HEAD')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$runId='clean-windows-build-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
# MSBuild FileTracker still has MAX_PATH-sensitive outputs in native modules.
# Keep the fresh checkout short without changing machine-wide path settings.
$checkout=Join-Path $projectRoot ('.runtime\c'+(Get-Date -Format 'HHmmss'))
$evidence=Join-Path $projectRoot ('evidence\'+$runId)
New-Item -ItemType Directory -Path $evidence | Out-Null
$sourceCommit=(& git -C $projectRoot rev-parse $Commit).Trim()
if($LASTEXITCODE -ne 0){throw 'Cannot resolve source commit'}
$record=@{startedAt=[DateTime]::UtcNow.ToString('o');sourceCommit=$sourceCommit;checkout=$checkout;status='RUNNING';scope='Fresh Mango checkout, verified original upstream source archive, fresh native dependencies; shared download caches permitted; unsigned packages';steps=@()}
function Save-Record { $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidence 'report.json') -Encoding UTF8 }
function Invoke-Step([string]$name,[scriptblock]$action) {
  $started=[DateTime]::UtcNow
  & $action
  if($LASTEXITCODE -ne 0){throw ($name+' failed with exit '+$LASTEXITCODE)}
  $record.steps+=@{name=$name;status='PASS';startedAt=$started.ToString('o');completedAt=[DateTime]::UtcNow.ToString('o')};Save-Record
}
Save-Record
try {
  Invoke-Step 'clone' { & git clone --no-hardlinks --quiet $projectRoot $checkout }
  Invoke-Step 'checkout' { & git -C $checkout checkout --quiet --detach $sourceCommit }
  $clean=& git -C $checkout status --porcelain
  if($clean){throw 'Initial checkout is not clean'}
  $record.initialCheckoutClean=$true
  $upstream=Get-Content -LiteralPath (Join-Path $checkout 'upstream.lock.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $archive=Join-Path $projectRoot '.runtime\vscode-source.zip'
  $archiveHash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower()
  if($archiveHash -ne $upstream.sourceArchiveSha256){throw 'Upstream archive hash mismatch'}
  $record.upstreamArchiveSha256=$archiveHash
  $vendor=Join-Path $checkout 'vendor'
  New-Item -ItemType Directory -Path $vendor | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($archive,$vendor)
  $extracted=@(Get-ChildItem -LiteralPath $vendor -Directory)
  if($extracted.Count -ne 1){throw 'Unexpected upstream archive layout'}
  $source=Join-Path $vendor 'code-oss'
  if(-not $extracted[0].FullName.StartsWith($vendor+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Archive source outside isolated vendor'}
  Move-Item -LiteralPath $extracted[0].FullName -Destination $source
  foreach($forbidden in @('node_modules','out','.build')){if(Test-Path -LiteralPath (Join-Path $source $forbidden)){throw ('Unexpected prepared source: '+$forbidden)}}
  $searchArchive=Join-Path $projectRoot '.runtime\downloads\ripgrep-v15.0.1-x86_64-pc-windows-msvc.zip'
  if(Test-Path -LiteralPath $searchArchive){
    $searchHash=(Get-FileHash -LiteralPath $searchArchive -Algorithm SHA256).Hash.ToLower()
    if($searchHash -ne 'bd28761f4918ea8fcb7a95f636b4422a915d55af268d9805be82d8ce0fdfc823'){throw 'Cached official ripgrep archive hash mismatch'}
    $downloadCache=Join-Path $checkout '.runtime\downloads'
    New-Item -ItemType Directory -Path $downloadCache -Force | Out-Null
    Copy-Item -LiteralPath $searchArchive -Destination (Join-Path $downloadCache ([IO.Path]::GetFileName($searchArchive)))
    $record.verifiedSearchDownloadCache=$searchHash
  }
  Push-Location $checkout
  try {
    Invoke-Step 'pinned-build-tools' { & npm.cmd install --prefix .runtime/build-tools --ignore-scripts --no-audit --no-fund --prefer-offline pnpm@12.16.0 }
    Invoke-Step 'core-lock' { & npm.cmd ci --prefix packages/core --ignore-scripts --no-audit --no-fund }
    Invoke-Step 'full-native-wrapper' {
      # Windows PowerShell treats native stderr progress as ErrorRecord under
      # Stop. Preserve both streams directly and decide by the native exit code.
      $builder=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'scripts/build-native.cjs' -WorkingDirectory $checkout -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $evidence 'build-stdout.log') -RedirectStandardError (Join-Path $evidence 'build-stderr.log')
      $global:LASTEXITCODE=$builder.ExitCode
    }
  } finally { Pop-Location }
  $manifestPath=Join-Path $checkout 'artifacts\win32-x64\manifest.json'
  $manifest=Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if($manifest.mangoCommit -ne $sourceCommit){throw 'Package source commit mismatch'}
  foreach($package in $manifest.packages){if((Get-FileHash -LiteralPath (Join-Path (Split-Path $manifestPath -Parent) $package.file) -Algorithm SHA256).Hash.ToLower() -ne $package.sha256){throw 'Package hash mismatch'}}
  Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $evidence 'manifest.json')
  $record.packages=$manifest.packages
  $record.finalTrackedChanges=@(& git -C $checkout diff --name-only HEAD)
  # Versioned evidence files are generated build outputs, not application source.
  $record.finalSourceChanges=@($record.finalTrackedChanges | Where-Object {$_ -notlike 'evidence/*'})
  if($record.finalSourceChanges.Count){throw 'Build modified tracked source'}
  $record.status='PASS'
} catch { $record.status='FAIL';$record.error=$_.Exception.Message;throw }
finally { $record.completedAt=[DateTime]::UtcNow.ToString('o');Save-Record }

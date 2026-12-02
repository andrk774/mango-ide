param([Parameter(Mandatory=$true)][ValidatePattern('^linux-container-build-[0-9]{8}-[0-9]{6}$')][string]$BuildRunId)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$docker=Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
$original=Get-Content -LiteralPath (Join-Path $root ('evidence\'+$BuildRunId+'\report.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
$state=(& $docker inspect $BuildRunId | ConvertFrom-Json)[0]
if($state.State.Running){throw 'Original build is still running'}
$archive=Join-Path $root '.runtime\linux-sysroot.tar.gz'
if((Get-FileHash -LiteralPath $archive).Hash.ToLower() -ne 'ac4b6b14b4cec027a22a51bbbb049b3504958a78106c8a8d5cec144206b767d1'){throw 'Pinned sysroot archive hash mismatch'}
$runId='linux-package-resume-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$inputs=Join-Path $root ('.runtime\'+$runId+'\inputs')
$evidence=Join-Path $root ('evidence\'+$runId)
New-Item -ItemType Directory -Path $inputs,$evidence -Force | Out-Null
Copy-Item -LiteralPath $archive -Destination (Join-Path $inputs 'linux-sysroot.tar.gz')
$packagingCommit=(& git -C $root rev-parse d249b08).Trim()
$bundle=Join-Path $root '.runtime\linux-packaging-source.bundle'
Copy-Item -LiteralPath $bundle -Destination (Join-Path $inputs 'source.bundle')
$utf8=New-Object Text.UTF8Encoding($false)
foreach($pair in @(@('resume-linux-package.sh','package-root.sh'),@('resume-linux-package-user.sh','package-user.sh'))){[IO.File]::WriteAllText((Join-Path $inputs $pair[1]),[IO.File]::ReadAllText((Join-Path $PSScriptRoot $pair[0])).Replace("`r`n","`n"),$utf8)}
$image=(& $docker commit $BuildRunId).Trim()
if($LASTEXITCODE -ne 0){throw 'Cannot preserve original builder filesystem'}
$container=(& $docker run --detach --name $runId --memory 10g --cpus 4 --env ('MANGO_SOURCE_DIRECTORY='+$original.sourceDirectory) --env ('MANGO_SOURCE_COMMIT='+$packagingCommit) --env ('MANGO_COMPILED_COMMIT='+$original.sourceCommit) --mount ('type=bind,source='+$inputs+',target=/inputs,readonly') --mount ('type=volume,source='+$original.volume+',target=/work') $image bash /inputs/package-root.sh).Trim()
if($LASTEXITCODE -ne 0){throw 'Cannot start packaging continuation'}
@{status='RUNNING';startedAt=[DateTime]::UtcNow.ToString('o');runId=$runId;container=$container;sourceCommit=$packagingCommit;compiledCommit=$original.sourceCommit;sourceDirectory=$original.sourceDirectory;originalBuild=$BuildRunId;image=$image;sysrootSha256=(Get-FileHash -LiteralPath $archive).Hash.ToLower();scope='Continue packaging the unchanged compiled application with a verified packaging-only source commit; not a second clean full build; original failed build retained';signed=$false} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'report.json') -Encoding UTF8
Write-Output $runId

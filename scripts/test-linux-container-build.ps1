param(
 [string]$BuilderImage='ubuntu:24.04@sha256:261d8cb462e9e7dba34577fd5e443220b1d9cc650157958bbab4523a5c5124e2',
 [ValidatePattern('^$|^linux-container-build-[0-9]{8}-[0-9]{6}-work$')][string]$ReuseLinuxVolume='',
 [ValidatePattern('^source(-[a-zA-Z0-9]+)?$')][string]$SourceDirectory='source',
 [switch]$PreparedBuilder
)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$docker=Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
if(-not (Test-Path -LiteralPath $docker)){throw 'Docker Desktop CLI not available'}
# Docker invokes its installed credential helper by name even for public pulls.
$env:PATH=(Split-Path $docker -Parent)+';'+$env:PATH
$runId='linux-container-build-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
$work=Join-Path $root ('.runtime\'+$runId)
$inputs=Join-Path $work 'inputs'
$evidence=Join-Path $root ('evidence\'+$runId)
New-Item -ItemType Directory -Path $inputs,$evidence -Force | Out-Null
$commit=(& git -C $root rev-parse HEAD).Trim()
$utf8=New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $inputs 'commit.txt'),$commit+"`n",$utf8)
& git -C $root bundle create (Join-Path $inputs 'mango.bundle') HEAD
if($LASTEXITCODE -ne 0){throw 'Source bundle failed'}
Copy-Item -LiteralPath (Join-Path $root '.runtime\linux-build-input\node.tar.xz') -Destination (Join-Path $inputs 'node.tar.xz')
Copy-Item -LiteralPath (Join-Path $root '.runtime\vscode-source.zip') -Destination (Join-Path $inputs 'vscode-source.zip')
if(Test-Path -LiteralPath (Join-Path $root '.runtime\ripgrep-linux.tar.gz')){
 $rgArchive=Join-Path $root '.runtime\ripgrep-linux.tar.gz'
 if((Get-FileHash -LiteralPath $rgArchive).Hash.ToLower() -ne '4499958bfd5252df3d9e7504127fd448e4a14fbf2805ef4f14baaa1bcf775188'){throw 'Linux ripgrep cache checksum mismatch'}
 Copy-Item -LiteralPath $rgArchive -Destination (Join-Path $inputs 'ripgrep-linux.tar.gz')
}
if((Get-FileHash -LiteralPath (Join-Path $inputs 'node.tar.xz')).Hash.ToLower() -ne '6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6'){throw 'Node archive hash mismatch'}
foreach($item in @(@('linux-container-build.sh','build-root.sh'),@('linux-container-build-user.sh','build-user.sh'))){$content=[IO.File]::ReadAllText((Join-Path $PSScriptRoot $item[0])).Replace("`r`n","`n");[IO.File]::WriteAllText((Join-Path $inputs $item[1]),$content,$utf8)}
$volume=if($ReuseLinuxVolume){$ReuseLinuxVolume}else{$runId+'-work'}
$image=$BuilderImage
$report=@{status='STARTING';startedAt=[DateTime]::UtcNow.ToString('o');sourceCommit=$commit;container=$runId;volume=$volume;inputs=$inputs;image=$image;sourceDirectory=$SourceDirectory;preparedBuilder=[bool]$PreparedBuilder;linuxDownloadCacheReuse=[bool]$ReuseLinuxVolume;memoryBytes=10737418240;cpus=4;processMemoryPolicy=@{nodeHeapMiB=4096;goMemoryLimit='2048MiB';goGc=50;goMaxProcs=2};scope='Linux package build in isolated Ubuntu24.04 container; not native GNOME/Wayland acceptance';signed=$false}
$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'report.json') -Encoding UTF8
$containerId=(& $docker run --detach --name $runId --memory 10g --cpus 4 --env ('MANGO_SOURCE_DIRECTORY='+$SourceDirectory) --env ('MANGO_PREPARED_BUILDER='+[int][bool]$PreparedBuilder) --mount ('type=bind,source='+$inputs+',target=/inputs,readonly') --mount ('type=volume,source='+$volume+',target=/work') $image bash /inputs/build-root.sh)
if($LASTEXITCODE -ne 0){$report.status='FAIL_START';$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'report.json') -Encoding UTF8;throw 'Docker builder did not start'}
$report.status='RUNNING';$report.containerId=$containerId.Trim();$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'report.json') -Encoding UTF8
$inspection=& $docker inspect $runId | ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Cannot record builder environment'}
@{containerId=$inspection[0].Id;imageId=$inspection[0].Image;memoryBytes=$inspection[0].HostConfig.Memory;nanoCpus=$inspection[0].HostConfig.NanoCpus;privileged=$inspection[0].HostConfig.Privileged;mounts=@($inspection[0].Mounts | Select-Object Type,Destination,RW);sourceCommit=$commit;inputHashes=@(Get-ChildItem -LiteralPath $inputs -File | Get-FileHash -Algorithm SHA256 | Select-Object Path,Hash)} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $evidence 'environment.json') -Encoding UTF8
Write-Output ('Builder started: '+$runId)

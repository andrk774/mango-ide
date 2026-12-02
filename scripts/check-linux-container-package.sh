#!/usr/bin/env bash
# Read-only checks: this is not graphical desktop acceptance.
set -euo pipefail
source_directory="${MANGO_SOURCE_DIRECTORY:-source}"
[[ "$source_directory" =~ ^source(-[a-zA-Z0-9]+)?$ ]]
cd "/work/mango-build/$source_directory"
printf 'SOURCE_COMMIT\n'
git rev-parse HEAD
printf 'TRACKED_SOURCE_DIFF\n'
git diff --exit-code HEAD
printf 'WORKTREE_STATUS\n'
git status --porcelain
printf 'DEBIAN_METADATA\n'
for package in artifacts/linux-x64/*.deb; do
  dpkg-deb --field "$package" Package Version Architecture Depends
done
printf 'PACKAGE_CHECKSUMS\n'
(cd artifacts/linux-x64 && sha256sum --check SHA256SUMS)
printf 'CLI_VERSION\n'
# Docker Desktop uses the WSL kernel; suppress only the launcher's WSL notice.
DONT_PROMPT_WSL_INSTALL=1 vendor/VSCode-linux-x64/bin/mango-ide --version
printf 'ELF_DEPENDENCIES\n'
dependencies=$(ldd vendor/VSCode-linux-x64/mango-ide)
printf '%s\n' "$dependencies"
if [[ "$dependencies" == *'not found'* ]]; then exit 1; fi
printf 'PASS_SOURCE_PACKAGE_CLI\n'

#!/usr/bin/env bash
set -euo pipefail
[[ "$MANGO_SOURCE_DIRECTORY" =~ ^source(-[a-zA-Z0-9]+)?$ ]]
source_root="/work/mango-build/$MANGO_SOURCE_DIRECTORY"
expected=ac4b6b14b4cec027a22a51bbbb049b3504958a78106c8a8d5cec144206b767d1
grep -Fx "$expected  x86_64-linux-gnu-glibc-2.28-gcc-10.5.0.tar.gz" "$source_root/vendor/code-oss/build/checksums/vscode-sysroot.txt"
echo "$expected  /inputs/linux-sysroot.tar.gz" | sha256sum --check
mkdir -p /tmp/vscode-amd64-sysroot
tar -xzf /inputs/linux-sysroot.tar.gz -C /tmp/vscode-amd64-sysroot
printf '%s' 'x86_64-linux-gnu-glibc-2.28-gcc-10.5.0.tar.gz' > /tmp/vscode-amd64-sysroot/.stamp
export PATH=/opt/node-v24.22.1-linux-x64/bin:$PATH
exec runuser -u mango-builder -- env PATH="$PATH" MANGO_SOURCE_DIRECTORY="$MANGO_SOURCE_DIRECTORY" MANGO_SOURCE_COMMIT="$MANGO_SOURCE_COMMIT" MANGO_COMPILED_COMMIT="$MANGO_COMPILED_COMMIT" bash /inputs/package-user.sh

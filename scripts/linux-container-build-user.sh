#!/usr/bin/env bash
set -euo pipefail
cd /work/mango-build
source_directory="${MANGO_SOURCE_DIRECTORY:-source}"
[[ "$source_directory" =~ ^source(-[a-zA-Z0-9]+)?$ ]]
git clone /inputs/mango.bundle "$source_directory"
cd "$source_directory"
git checkout --detach "$(cat /inputs/commit.txt)"
test -z "$(git status --porcelain)"
mkdir -p vendor .runtime/build-tools evidence
echo 'a47f9b00c782dd5a15a9e4f2c0a899bf25160179edbfe8302c0bf84eb914958c  /inputs/vscode-source.zip' | sha256sum --check
unzip -q /inputs/vscode-source.zip -d vendor
mv vendor/vscode-661626d0e72f97806550790a98fb87116c9db825 vendor/code-oss
node --version
echo '6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6  /inputs/node.tar.xz' | sha256sum --check
npm install --prefix .runtime/build-tools --ignore-scripts --no-audit --no-fund --prefer-offline --fetch-timeout=60000 --fetch-retries=1 pnpm@12.16.0
npm ci --prefix packages/core --ignore-scripts --no-audit --no-fund
if [[ -f /inputs/ripgrep-linux.tar.gz ]]; then
  echo '4499958bfd5252df3d9e7504127fd448e4a14fbf2805ef4f14baaa1bcf775188  /inputs/ripgrep-linux.tar.gz' | sha256sum --check
  mkdir -p /tmp/vscode-ripgrep-cache-1.17.1
  cp /inputs/ripgrep-linux.tar.gz /tmp/vscode-ripgrep-cache-1.17.1/ripgrep-v15.0.1-x86_64-unknown-linux-musl.tar.gz
fi
node scripts/build-native.cjs

#!/usr/bin/env bash
set -euo pipefail
cd "/work/mango-build/$MANGO_SOURCE_DIRECTORY"
git diff --exit-code HEAD
git fetch /inputs/source.bundle "$MANGO_SOURCE_COMMIT"
test "$(git diff --name-only "$MANGO_COMPILED_COMMIT" "$MANGO_SOURCE_COMMIT")" = 'patches/code-oss-mango-build.json'
git checkout --detach "$MANGO_SOURCE_COMMIT"
test "$(git rev-parse HEAD)" = "$MANGO_SOURCE_COMMIT"
git diff --exit-code HEAD
node scripts/build-patches.cjs vendor/code-oss
test -f vendor/VSCode-linux-x64/resources/app/extensions/mango/secret-store.js
test -f vendor/VSCode-linux-x64/resources/app/out/vs/workbench/workbench.desktop.main.js
cd vendor/code-oss
pnpm_entry=../../.runtime/build-tools/node_modules/pnpm/bin/pnpm.mjs
node "$pnpm_entry" run gulp vscode-linux-x64-prepare-deb
node "$pnpm_entry" run gulp vscode-linux-x64-build-deb
cd ../..
node scripts/build-package.cjs
node --test packages/core/test/*.test.cjs extensions/mango/test/*.test.js
node scripts/check-package-components.cjs --app vendor/VSCode-linux-x64 --out evidence/linux-resume-components.json
git diff --exit-code HEAD

# Building Mango IDE

Source pin: Code-OSS1.148.0, commit
`661626d0e72f97806550790a98fb87116c9db825`; see `upstream.lock.json`.
Use Node24.22.1 and pnpm12.16.0 on the native target architecture. Upstream native
modules target Electron43.8.10 and are compiled from source. Do not reuse
node_modules across platforms, ABIs or runtimes.

## Checkout and isolated tools

Checkout the pinned source into `vendor/code-oss` (ignored by Mango Git).
The first attempted shallow clone stalled without checking out source. The
exact-commit archive was then downloaded and extracted (21627 files), SHA-256
`a47f9b00c782dd5a15a9e4f2c0a899bf25160179edbfe8302c0bf84eb914958c`.
The resulting source is available in `vendor/code-oss` with Mango branding applied.

```text
git clone https://github.com/microsoft/vscode.git vendor/code-oss
git -C vendor/code-oss checkout --detach 661626d0e72f97806550790a98fb87116c9db825
```

Create `.runtime/build-tools`, then:

```text
npm install --prefix .runtime/build-tools --ignore-scripts --no-audit --no-fund pnpm@12.16.0
npm ci --prefix packages/core --ignore-scripts --no-audit --no-fund
node scripts/build-native.cjs
```

The wrapper checks Node/package manager pins, applies Mango product identifiers,
copies the built-in extension/core, installs the frozen upstream lock and invokes
the documented upstream `gulp vscode-win32-x64`, `vscode-linux-x64`, or
`vscode-darwin-arm64` task on its native host. Compilation errors remain failures.
The wrapper does not claim installers or signed packages exist merely because a
command was prepared.

## Native prerequisites

Windows needs the C++ toolchain, Windows SDK and Spectre libraries documented by
upstream, plus Python for node-gyp. Install the Microsoft-signed prerequisites:

```powershell
& .\scripts\build-prerequisites.ps1
```

This runs the official Visual Studio Build Tools bootstrapper with the VCTools
workload, Windows11SDK.26100, VC.Runtimes.x86.x64.Spectre, VC.ATL.Spectre and
VC.ATLMFC.Spectre components, at `C:\BuildTools\MangoIDE`. Windows may require an
administrator confirmation; the script does not bypass elevation. It validates
the bootstrapper Authenticode signer before execution and accepts only success
or restart-required exit codes. A required restart is reported, never automatic.
`build-native.cjs` uses `vswhere` to discover complete Visual Studio installations
with C++ tools, including custom paths, and passes their supported `vs*_install`
override to upstream. It detects a per-user Python installation when no explicit
Python configuration was supplied. These changes affect the build subprocess
environment only.

Linux needs the compiler and upstream native development libraries (including
X11/XKB/Secret Service discovery via pkg-config). Available WSL Ubuntu26.04.1
does not establish Ubuntu24.04 GNOME/Wayland acceptance.

macOS needs Apple Silicon, matching Node and Xcode command-line tools. A native
Mac was not available. The upstream packaged APP still needs DMG creation,
native smoke tests, signing and notarization before release acceptance.

## Current limits

The branding script sets distinct profile, bundle, protocol, installer and mutex
identifiers; removes marketplace/update/telemetry/Copilot service configuration
by writing an explicit product allowlist; copies Mango as a built-in extension.
`build-icons.cjs` creates original Mango PNG/ICO/ICNS marks for native resources.
Network behavior has not been audited in a running Mango binary.
The unsigned pilot uses upstream `dev` quality so the installer does not bundle
Microsoft's stable/insider Explorer AppX shell extension. Mango profile and
application identifiers are still explicit and separate from Code-OSS/VS Code.
`patches/code-oss-mango-build.json` is the upstream integration source patch for the
pinned commit. It excludes the local Copilot extension compile task and filters
Copilot extension/CLI-shim files from the package. `build-patches.cjs` verifies
the expected source context, applies it idempotently, and rejects source drift.
The package manifest records the patch SHA-256. This does not remove all
upstream AI implementation or core dependencies; their locked integrity remains
unchanged. Runtime network auditing is a separate acceptance requirement.
Packaging uses the inspected upstream `vscode-win32-x64-inno-updater`, `vscode-win32-x64-user-setup` and
`vscode-linux-x64-prepare-deb`/`vscode-linux-x64-build-deb` targets, PowerShell ZIP,
tar, and native hdiutil for DMG. `build-package.cjs` requires every target format
and emits SHA256SUMS plus source/platform manifest. Windows EXE and ZIP were
produced and tested on 2026-12-02; Linux/macOS packages remain unbuilt.

## Verified Windows packages (2026-12-02)

Final files are in `artifacts/win32-x64/`: `Mango-IDESetup.exe` (291766234 bytes),
`Mango-IDE-win32-x64.zip` (422840759 bytes), `SHA256SUMS`, and `manifest.json`.
They are unsigned. Product branding, license files, bundled Mango and absence
of the Copilot extension were inspected. Core upstream AI dependencies remain.

The full native build at source `22ccdd1` successfully compiled the application,
extensions and 564 Node compile-cache entries across all five process types.
It then failed at installer creation because the wrapper omitted the upstream
Inno helper task. Commit `65af22b` adds that task. With the same verified app
output, these remaining stages completed successfully:

```text
# In vendor/code-oss, using the isolated pinned pnpm and clean build environment:
pnpm run gulp vscode-win32-x64-inno-updater
pnpm run gulp vscode-win32-x64-user-setup
# From the Mango root:
node scripts/build-package.cjs
```

Logs: `evidence/native-windows-build-20261202-114046*` and
`evidence/native-windows-installer-resume-20261202-114743*`.
`evidence/windows-installer-resume-provenance.json` records unchanged app source,
bundle hashes, upstream/helper provenance and the resumed packaging boundary.
The manifest truthfully records a dirty worktree (evidence files); a complete
single-command replay from a clean checkout has **not** been performed.

Both final formats passed three launches without host Node in child PATH:
bundled Mango activation, editor apply/Undo, case rename/Undo, file search,
Git status and native terminal exit. All 36 checks passed; observed readiness
was 2763–6583 ms. `evidence/windows-package-validation.json` links exact hashes
and results. Test installation was removed using its own uninstaller; isolated
project/profile survived. This does not validate update N to N+1.

Two real startup defects were fixed in source: Copilot-only onboarding and an
unconditional default-account provider. The absent-provider path now starts
normally; diagnostic manually patched copies were never packaged. Windows
smoke scripts also clear toolhost environment variables and preserve native
exit codes. No OpenAI requests were made; full acceptance/signing remain open.

`.github/workflows/native-build.yml` is a manual-only matrix for prepared,
authorized self-hosted native runners with the `mango-build` label. Windows,
Linux x64 and macOS ARM64 are separate jobs. It does not register runners or
publish releases; it has not executed on remote CI. Install native prerequisites
and the exact Node version on each runner before dispatch. User-facing OS
acceptance remains separate from a successful build job.

Actual upstream references:
https://github.com/microsoft/vscode/wiki/How-to-Contribute#packaging
https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.ts
https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.win32.ts
https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.linux.ts

## Actual build attempts and development extension

Windows source build reached upstream preinstall and failed its native compiler
check: `Invalid C/C++ Compiler Toolchain`. See
`evidence/native-windows-build-compiler.log`. The first attempt also exposed
missing node-gyp environment injection; the wrapper now explicitly passes the
bundled pinned pnpm node-gyp path, and the corrected attempt reached the compiler
check. Neither failure is a successful native build.

On 2026-12-01 the official Microsoft Build Tools 2026 installer completed with
exit code 0 at `C:\BuildTools\MangoIDE`: version18.12.12412.261, MSVC14.52.37025,
Windows SDK26100 and the upstream Spectre components. No reboot was requested.
See `evidence/windows-toolchain-install.json` and
`evidence/windows-toolchain-bootstrapper.log`; `windows-toolchain-discovery.json`
records the completed instance. A first interrupted installation produced no
completion result; the resumed official installer completed successfully.
The frozen dependency prefetch also completed with exit0 (2172packages),
`evidence/native-windows-fetch.json`. The subsequent native build passed the
previous compiler prerequisite check and started Electron headers preparation.
That stage alone does not establish a built executable.

The next build compiled native modules but failed downloading `@vscode/ripgrep`
1.17.1 because GitHub's release API returned HTTP403. Failure logs remain in
`evidence/native-windows-build-20261201-2333*`. On 2026-12-02 the official
release metadata and direct Microsoft release archive were available.
`build-ripgrep.cjs` verifies the release archive SHA-256, populates the upstream
cache and repairs an interrupted empty `bin` directory. The wrapper also checks
the final binary hash and version: upstream's **v15.0.1 release tag contains a
binary reporting ripgrep15.0.0 (rev3a612f88b8)**. Both identities are recorded in
`evidence/windows-ripgrep-artifact.json`; no different release was substituted.
No authentication token is passed to the dependency downloader, which prints
its request options. The same pinned node-gyp is exposed through a local PATH
shim for dependencies that invoke it by name; system PATH remains unchanged.
The SDK x64 tool directory is also exposed only to the build process: upstream
package preparation invokes `signtool.exe` to remove signatures before changing
resource metadata. This is not package signing and uses no publisher certificate.
The editor's actual search dependency is `@vscode/ripgrep-universal`1.18.0;
legacy `@vscode/ripgrep`1.17.1 is a transitive dependency. The Windows executables
in both packages have the same verified SHA-256. The final install guard checks
the universal package used by the editor. Its first wrong root-path assumption
failed explicitly and is preserved in the `20261202-103634` build evidence.

The archive build patch also guards upstream postinstall's two local Git
configuration writes behind the existence of the source's own `.git`. This
prevents an archive nested in Mango from changing Mango's repository settings.
The first already-running postinstall had set two previously absent values;
only those exact values were removed afterward. Idempotence and refusal of
unexpected source without partial writes are checked in
`evidence/windows-build-patch-git-guard.json`.

Windows product metadata and installer publisher are Mango IDE contributors;
upstream copyright and notices remain intact. Unconfigured publisher/support/
update URLs are omitted, and installer wizard bitmaps use the original Mango
mark. The late Copilot shim preparation task is excluded together with its
extension. Upstream Chat/AgentHost AI features and the Copilot terminal command
are disabled by default in the compiled configuration; Mango's own assistant
does not use those settings. Changing these source defaults requires a full
desktop rebundle. No package-only shortcut is provided by the wrapper.
Windows ZIP contains application files at its root and an empty `data/` for
portable mode. A nonempty staging profile causes packaging to fail, preventing
test/user history from entering the archive.
The Mango extension includes its own MIT `LICENSE.txt`; the application's
upstream license and third-party notices are retained separately.

Mango 0.1.1 retains Code-OSS, Git, `github` and `github-authentication`.
The distribution excludes Microsoft sign-in, Copilot SDK/API/runtime/launchers,
MSAL and Azure Dev Tunnels. Pinned source/build dependencies remain available
for upstream type checking; they are filtered before ASAR packaging. Copilot
and Dev Tunnels runtime entrypoints use explicit unavailable adapters, while
Mango's assistant and ordinary SSH remain separate. GitHub uses its upstream
Device Code/PAT flow for this product; PAT input is masked.

After the full desktop build, `scripts/check-package-components.cjs` checks
loose files, ASAR members, dependency declarations and required extensions.
Any forbidden component or inventory error stops the build before creating
an installer. The same check should run against extracted ZIP and installed
EXE payloads. This inventory is not a complete dependency vulnerability audit.

Build child processes clear inherited `VSCODE_*` and `ELECTRON_RUN_AS_NODE`
variables. When building from an editor-hosted terminal/tool, an inherited
`VSCODE_ESM_ENTRYPOINT` can incorrectly start the host's extension-host entrypoint
instead of the new application, and reuse the host's cache configuration.
The parent environment is unchanged. Native smoke launchers apply the same
isolation; upstream compile-cache generation remains enabled for this build.

WSL Ubuntu26.04.1 dependency installation failed with
`sudo: interactive authentication is required`; see `evidence/linux-build-blocker.txt`.
A user-scoped Node24.22.1 Linux runtime was downloaded and verified against the
upstream SHA256 manifest, but no system privilege escalation or native library
installation occurred. A prepared Linux builder is still required.

A separate development VSIX can be built after staging the pinned source:

```text
npm install --prefix .runtime/build-tools --ignore-scripts --no-audit --no-fund @vscode/vsce@4.1.1
node scripts/build-extension.cjs
```

Output: `artifacts/development/mango-assistant-0.1.0.vsix` and SHA256SUMS.
This is a development extension for an existing compatible editor, not a
standalone Mango IDE installer. Packaging excludes tests, evaluation-only SDK,
node_modules and environment files. The final extension list must be inspected
and installation tested in an isolated editor profile. Do not represent this
artifact as completion of D02 or any three-platform final-package criterion.

Final development VSIX was inspected (21 entries; no evaluation/node_modules,
tests or environment files) and installed with VS Code CLI into isolated
`.runtime/package-smoke/profile` and `extensions` directories. CLI listing
reported `mango.mango-assistant@0.1.0`; the installed core loaded successfully.
Evidence and exact artifact SHA-256: `evidence/development-vsix-current.json`.
This installation check is not native GUI acceptance of standalone Mango IDE.

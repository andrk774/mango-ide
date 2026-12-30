> Linux 0.1.4 clean native build d249b08 PASS, DEB/TAR.GZ in artifacts/linux-x64. See [Linux proof and limitations](docs/LINUX_READINESS_2026-12-02.md). This supersedes earlier failed versioned attempts below.

> Current Windows packages: 0.1.4, source f3cfee7, clean build and EXE/ZIP/update checks PASS. See [current evidence](docs/READINESS_0.1.4_2026-12-02.md). Versioned runs below are historical. Remote source CI passed on Windows/Ubuntu/macOS: [publication results](docs/PUBLICATION_2026-12-02.md). Native build runners remain unconfigured.

# Building Mango IDE

New candidate workflow: `.github/workflows/native-hosted.yml` prepares hosted Windows/Linux runners, builds unsigned packages and checks Windows package activation / Linux CLI. A successful job is still not full platform acceptance. `.github/workflows/workbench.yml` separately builds the development VSIX.

Mango uses Code-OSS 1.148.0 at commit `661626d0e72f97806550790a98fb87116c9db825`. The source archive, Node 24.22.1, pnpm 12.16.0 and Electron 43.8.10 are pinned in [upstream.lock.json](upstream.lock.json). Native modules are built for the target Electron ABI. Do not copy `node_modules` between platforms, architectures or runtimes.

## Source and tools

Use a short Windows checkout path near the drive root. The pinned MSBuild FileTracker has MAX_PATH-sensitive native-module outputs; the wrapper rejects paths that exceed the limit without changing system-wide settings.

Stage the exact upstream source in the ignored `vendor/code-oss` directory:

```text
git clone https://github.com/microsoft/vscode.git vendor/code-oss
git -C vendor/code-oss checkout --detach 661626d0e72f97806550790a98fb87116c9db825
npm install --prefix .runtime/build-tools --ignore-scripts --no-audit --no-fund pnpm@12.16.0
npm ci --prefix packages/core --ignore-scripts --no-audit --no-fund
npm ci --prefix extensions/mango --ignore-scripts --no-audit --no-fund
node scripts/build-native.cjs
```

An exact-commit archive is also supported. Its required SHA-256 is `a47f9b00c782dd5a15a9e4f2c0a899bf25160179edbfe8302c0bf84eb914958c`. Archive postinstall skips upstream local Git configuration writes when the upstream directory has no `.git`, protecting the parent Mango repository configuration.

The wrapper checks pins, applies context-checked source patches and branding, installs the frozen dependency lock, copies the built-in extension/core, builds icons, compiles the desktop, checks excluded components and creates every required package. Source drift, compilation errors, missing formats and component-inventory failures stop the build.

## Native prerequisites

Windows requires Python, C++ tools, Windows SDK and upstream Spectre libraries. The supplied script verifies the Microsoft bootstrapper signature before installing VCTools, Windows11SDK.26100, VC.Runtimes.x86.x64.Spectre, VC.ATL.Spectre and VC.ATLMFC.Spectre:

```powershell
& .\scripts\build-prerequisites.ps1
```

The verified local installation is Build Tools 2026 at `C:\BuildTools\MangoIDE`, version 18.12.12412.261, MSVC 14.52.37025 and SDK 26100; see [toolchain evidence](evidence/windows-toolchain-install.json). Required restarts are reported, never automatic. The build discovers tools with `vswhere`, exposes pinned node-gyp/Python/SDK tools only to children, and clears inherited `VSCODE_*`/`ELECTRON_RUN_AS_NODE`. SDK signtool is used for upstream resource preparation; this does not mean Mango packages are signed.

Linux requires C/C++ tools, make, Python, pkg-config, packaging tools and X11/XKB/Secret Service development libraries. The explicit Ubuntu 24.04 package list is in [linux-container-build.sh](scripts/linux-container-build.sh). Run the isolated builder with:

```powershell
& .\scripts\test-linux-container-build.ps1
```

It uses verified inputs and a separate Linux volume. Container compilation does not establish Ubuntu 24.04 GNOME/Wayland desktop acceptance. See [Linux evidence and limits](docs/LINUX_READINESS_2026-12-02.md).

macOS requires Apple Silicon, matching Node, Xcode command-line tools and native hdiutil for DMG creation. To use a standard GitHub-hosted Mac instead of a prepared runner, dispatch `native-build.yml` on main with `target=darwin-arm64`, `hosted_macos=true` and signing disabled. The fixed choices for `macos_image` are `macos-26` and `macos-15`. Both require Apple Silicon. If the hosted runner pool is full, the other image can be selected without changing the build inputs. This job verifies the DMG with hdiutil and publishes the development VSIX separately. Packaging alone does not establish macOS acceptance or notarization.

The macOS installer stages only `Mango IDE.app` and the `Applications` shortcut. The packager uses native macOS tools to check the bundle identifier, the arm64 executable and the compressed disk image. It then mounts the volume read-only, checks the application again, verifies the shortcut and detaches the volume. These checks do not launch the editor. To install an accepted build, open the DMG, drag Mango IDE to Applications and eject the volume. This workflow does not provide Developer ID signing or Apple notarization.

## Contents and provenance

Outputs are in `artifacts/<platform>-<arch>/` with `manifest.json` and `SHA256SUMS`. The manifest records source commit, dirty state, upstream pin, patch/package hashes and signature status. Required formats are Windows user EXE/portable ZIP, Linux DEB/TAR.GZ and macOS APP inside DMG. Windows runs upstream Inno helper/user-setup tasks; Linux runs upstream DEB preparation/build tasks. The ZIP has application files at its root and empty `data/`; a nonempty staging profile fails packaging.

Code-OSS, Git, `github` and `github-authentication` are retained. Distribution filters exclude Microsoft sign-in, MSAL, Copilot extensions/SDK/runtime/launchers and Azure Dev Tunnels. Upstream build dependencies needed for compilation can remain outside delivered packages. Runtime adapters report excluded services as unavailable. Ordinary SSH and Mango's assistant remain separate. Inventory checks examine loose files, ASAR entries and dependency declarations; they do not prove absence of every vulnerability.

Mango has distinct profile, bundle, protocol, installer and mutex identifiers. Product configuration excludes unconfigured marketplace, update, telemetry and Copilot feeds. Upstream copyright/notices remain. The unsigned pilot uses upstream dev quality to omit the stable/insider Explorer AppX shell extension. Upstream chat/agent defaults are disabled by source patch; this does not remove every upstream AI-related source file.

The supported `FOUNDRY_LOCAL_SKIP_INSTALL=1` flag skips unused ONNX downloads: upstream excludes Foundry prebuilds from packaging and Mango has no dictation feed. Windows ripgrep downloads are hash-verified. The pinned upstream release tag v15.0.1 contains a binary reporting 15.0.0 (rev3a612f88b8); see [artifact provenance](evidence/windows-ripgrep-artifact.json).

The hosted Linux workflow prepares the pinned `v20260212-405735` sysroot from
the official direct release asset. It checks SHA256 against the pinned upstream
checksum file before extraction and populates upstream's ordinary `.stamp`
cache, as in `scripts/resume-linux-package.sh`. This avoids a GitHub release API
lookup that returned HTTP 403 twice on 2026-12-12. An existing sysroot directory
is not overwritten, and checksum/network errors still stop the build.

## Clean checkout replay and verification

```powershell
& .\scripts\test-clean-windows-build.ps1 -Commit HEAD
```

This creates a fresh short checkout, verifies/extracts the previously downloaded `.runtime/vscode-source.zip`, rejects prepared upstream node_modules/out/.build, installs fresh native dependencies and runs the whole wrapper. Download caches are permitted; the optional official ripgrep cache is hash-verified. The original upstream archive must be present locally. Package hashes and tracked product-source changes are checked separately from generated evidence.

The complete Windows 0.1.2 replay at source `2400d3c1908559b2622749c153fbdace2668d228` passed on 2 December 2026: [report](evidence/clean-windows-build-20261202-152923/report.json). No tracked product source changed. This establishes a fresh build from pinned inputs, **not bit-for-bit reproducibility** of independent installers.

Windows 0.1.3 uses source `8cadeb8bf85e53d1044835e2f1743f63422686b3`. Its [clean replay](evidence/clean-windows-build-20261202-163255/report.json), [package suite](evidence/windows-release-0.1.3-20261202-165422/summary.json) and [0.1.2 → 0.1.3 update](evidence/windows-update-20261202-170537/summary.json) passed. The exact checked packages are now in `artifacts/win32-x64`; [promotion evidence](evidence/windows-readiness-promotion-0.1.3.json) records hashes and the preserved 0.1.2 archive. Earlier failed/interrupted reports, including DNS/download failures, remain preserved and are not counted as passes.

Run verification against completed packages:

```powershell
& .\scripts\test-windows-release.ps1 -Packages '<candidate directory>'
& .\scripts\test-windows-update.ps1 -OldPackages '<old directory>' -NewPackages '<candidate directory>'
```

The release suite checks ZIP and isolated installed EXE, file/crash behavior, rendered-panel keyboard interactions, panel asset-load failure/recovery, storage, component inventory and observed network use. Use `-RunOpenAI` only with configured encrypted credentials and the approved shared budget. Install/update tests must run serially because they share an installer registry identity. Diagnostic source overlays do not establish final-package acceptance.

Network observation was repeated for the final 0.1.3 ZIP during startup and panel opening with a fresh profile: [PASS_OBSERVED_SCOPE](evidence/windows-network-20261202-170434/summary.json). No external HTTP requests were observed in that scenario. Correlated IPv6 route-probe events were reviewed separately; Chromium NetLog and an extension-host undici observer do not capture every native socket operation. See [coverage and results](docs/NETWORK_AUDIT_2026-12-02.md).

Historical Linux attempt at source `87bb9b5` [failed during dependency download](evidence/linux-container-build-20261202-172711/report.json): repeated HTTP 403 from the GitHub release API for ripgrep. The container had 10 GiB and was not OOM-killed. It was superseded by the successful clean 0.1.4 build `d249b08` and protected-storage checks documented at the top of this page. Full native Linux desktop acceptance remains incomplete.

Packages remain **unsigned by user decision**. Technical/public-release acceptance is tracked separately in [acceptance.json](acceptance.json). The manual workflow `.github/workflows/native-build.yml` targets prepared authorized self-hosted native runners with the mango-build label; no remote CI execution, runner registration, publication or signing is implied.

Pinned upstream references:

- [Packaging documentation](https://github.com/microsoft/vscode/wiki/How-to-Contribute#packaging)
- [Desktop tasks](https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.ts)
- [Windows tasks](https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.win32.ts)
- [Linux tasks](https://raw.githubusercontent.com/microsoft/vscode/1.148.0/build/gulpfile.vscode.linux.ts)

The optional development VSIX is for an existing compatible editor. It is not a standalone Mango installer and does not close native package/platform acceptance.

Linux and macOS use the ordinary upstream OSS product configuration with no distribution quality flag. Pre-generated Node compile caches are optional in Code OSS. These builds reject leftover cache entries and record the cache policy in the manifest. Windows retains its existing dev packaging configuration.

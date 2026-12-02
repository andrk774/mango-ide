> Linux DEB/TAR.GZ now pass clean build, CLI and observed WSL2 keyring checks; full target desktop acceptance remains open. [Latest Linux result](docs/LINUX_READINESS_2026-12-02.md).

> Current checkpoint: Windows 0.1.4 EXE/ZIP and update from 0.1.3 PASS. Linux protected storage passed in WSL2 Ubuntu26.04/Xvfb/GNOME Keyring; native Ubuntu24.04 GNOME/Wayland, Mac and remote CI remain unverified. [Current evidence](docs/READINESS_0.1.4_2026-12-02.md). The versioned evidence below is historical.

# Target platforms and verified scope

Checkpoint: 2 December 2026. Required targets are not claims of completed support. Exact acceptance results and evidence hashes are in [acceptance.json](acceptance.json).

| Target | Required packages | Acceptance environment | Current evidence and limits |
|---|---|---|---|
| windows-x64 | User EXE, portable ZIP | Windows 11 x64, ordinary user | Final 0.1.3 artifacts are in artifacts/win32-x64. Clean build, both package suites, panel loading/recovery and update from 0.1.2 passed. An additional real renderer-crash/reopen scenario passed with exact unsaved-buffer recovery. Packages are unsigned. |
| linux-x64 | DEB, TAR.GZ | Ubuntu 24.04 LTS GNOME/Wayland | Clean source 87bb9b5 failed during ripgrep download (HTTP 403); DEB/TAR packages are not accepted. This is not the required desktop. Persistent Linux secret storage is unimplemented. Native desktop acceptance is not complete. |
| darwin-arm64 | APP in DMG | Apple Silicon, supported macOS | No Mac or macOS ARM64 runner is available. Build, desktop acceptance, safeStorage behavior and native package verification remain blocked. |

Windows evidence runs on Windows 11 Pro 10.0.22631 x64 with Build Tools 2026 18.12.12412.261, MSVC 14.52.37025 and SDK 26100. Code-OSS 1.148.0 pins Electron 43.8.10, build Node 24.22.1 and pnpm 12.16.0. Application execution checks remove host Node from child PATH; Node remains installed on the machine.

Fresh-checkout Windows replay passed for 0.1.2 source 2400d3c and 0.1.3 source 8cadeb8: [final build report](evidence/clean-windows-build-20261202-163255/report.json). The final EXE/ZIP were tested without source overlays: [package suite](evidence/windows-release-0.1.3-20261202-165422/summary.json), [update](evidence/windows-update-20261202-170537/summary.json), [promoted artifact hashes](evidence/windows-readiness-promotion-0.1.3.json). Successful source replay does not establish bit-identical independent builds.

The Linux builder uses separate native dependencies, verified inputs and a Docker volume limited to 4 CPU/10 GiB, without privileged mode, host namespaces or mounted Docker socket. Earlier 6 GiB runs and their failures are retained. The latest [linux-container-build-20261202-172711](evidence/linux-container-build-20261202-172711/report.json) failed during ripgrep download (HTTP 403); final Linux packages are not confirmed. See [Linux readiness](docs/LINUX_READINESS_2026-12-02.md). Linux source tests passed 64 checks with one Windows-only ACL check skipped. A container build cannot close GNOME/Wayland UI, protected-storage, keyboard, update or live-AI acceptance. Chromium sandbox and OS protections are not disabled to substitute for native desktop testing.

The initial macOS target family is macOS 26 on Apple Silicon, subject to pinned Electron/upstream compatibility verification and a recorded patched native machine. No support claim is made for Rosetta, macOS Intel, Windows ARM, Linux ARM or alternate formats.

Runtime network checks cover specific Windows startup/panel scenarios, not all system traffic. [The network report](docs/NETWORK_AUDIT_2026-12-02.md) states observer coverage and gaps. Real GitHub/OpenAI checks and diagnostic fault injections are separate from those no-key network scenarios.

Unsigned Windows packages are explicitly accepted for this development stage. Public-distribution criteria R01/R02 still require publisher signing and macOS notarization; no certificate/service has been provided. Remote native CI runners are unavailable: prepared workflows do not prove completed CI jobs. Local checks improve readiness while these external requirements remain open. See [BUILD.md](BUILD.md) for commands and package provenance.

Upstream target references recorded with the pinned version:

- [Code-OSS 1.148 release](https://code.visualstudio.com/updates/v1_148)
- [Platform requirements](https://code.visualstudio.com/docs/supporting/requirements)
- [Build prerequisites](https://github.com/microsoft/vscode/wiki/How-to-Contribute)
- [Pinned manifest](https://raw.githubusercontent.com/microsoft/vscode/1.148.0/package.json)

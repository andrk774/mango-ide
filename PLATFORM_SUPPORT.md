# Target platforms and actual environment

These are required targets, not claims of completed support.

| Target | Required packages | Acceptance environment | Current evidence |
|---|---|---|---|
| windows-x64 | user EXE, portable ZIP | Windows 11 x64, ordinary user | Both final formats built and tested on 2026-12-02: 3 launches each, 36 checks passed, 2763–6583 ms readiness with host Node removed from PATH. Unsigned. Host Windows 11 Pro 10.0.22631 x64; Build Tools2026 18.12.12412.261, MSVC14.52, SDK26100. Full acceptance and clean-checkout replay incomplete. |
| linux-x64 | DEB, TAR.GZ | Ubuntu24.04 LTS GNOME/Wayland | Available WSL Ubuntu26.04.1 x64 is an auxiliary build environment, not the specified desktop. GCC/G++/make/Python3 present; pkg-config missing. |
| darwin-arm64 | APP in DMG | Apple Silicon, supported macOS | No native Mac, VM or remote runner supplied. Exact macOS release/patch and safeStorage backend require native confirmation. |

Code-OSS1.148.0 pins Electron43.8.10 and build Node24.22.1, pnpm12.16.0.
The initial macOS target family is macOS26 on Apple Silicon, subject to pinned
Electron/upstream minimum-OS verification and a recorded patched native machine
before acceptance. No claim is made for Rosetta, macOS Intel, Windows ARM,
Linux ARM or alternate package formats.

The upstream platform requirements currently name supported Windows client
versions, macOS releases receiving Apple security updates, and Linux with
glibc>=2.28/GLIBCXX>=3.4.25. Mango's narrower target matrix still requires its
own final-package tests. WSL/container/dev-extension tests do not close it.

Sources (checked2026-12-01):
https://code.visualstudio.com/updates/v1_148
https://code.visualstudio.com/docs/supporting/requirements
https://github.com/microsoft/vscode/wiki/How-to-Contribute
https://raw.githubusercontent.com/microsoft/vscode/1.148.0/package.json

Public distribution R01/R02 is blocked on publisher certificates and native
signing/notarization access. The verified Microsoft Build Tools installer
completed successfully for the requested Windows build. No OS protection bypass or paid
runner registration has been performed.

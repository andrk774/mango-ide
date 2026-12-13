# Windows signing for Mango IDE

The signing pipeline is prepared, but no release certificate is connected and no signed Mango package has been produced by this change. Unsigned CI candidates continue to have `signed: false` in their package manifest. SHA256 checksums establish file integrity; they are not a publisher signature.

## Prepare a signing runner

1. Obtain an identity accepted for Authenticode code signing. Install its certificate in the Windows runner's `CurrentUser\My` or `LocalMachine\My` store with access to the private key through its supported hardware/security provider. Do not commit a PFX, password or private key. This implementation selects a certificate in the Windows store; Azure Artifact Signing uses a different provider integration and is not connected by this workflow.
2. Use a dedicated runner labelled `self-hosted`, `Windows`, `X64`, `mango-signing`. Restrict its runner group to this repository and the reviewed signing workflow on `main`. Do not expose a signing identity to runners that execute pull requests or arbitrary workflow branches. Protect `main` and the `code-signing` GitHub environment with deployment-branch restrictions and approval rules before provisioning the key.
3. Install the prerequisites in `BUILD.md`, including the pinned Node.js version and the Windows SDK with `signtool.exe`. The signing identity must be valid, have the code-signing EKU, and be trusted by Windows. Self-signed leaf certificates are rejected.
4. Configure the `code-signing` environment variables: `MANGO_SIGN_CERT_SHA1` (40-character certificate thumbprint, not a private key), optionally `MANGO_SIGN_STORE` (`CurrentUser` by default, or `LocalMachine`), and optionally `MANGO_SIGN_TIMESTAMP_URL` (RFC3161 timestamp endpoint; default `http://timestamp.digicert.com`). The SHA1 thumbprint only selects the certificate; file and timestamp digests use SHA256.
5. On reviewed `main`, manually dispatch **Native Mango build (prepared runners)** with `target=windows-x64` and `sign_windows=true`. The workflow rejects another branch or target. This document does not provision an account, buy a certificate, or dispatch a signed build.

## What is signed and checked

Packaging requires an empty output directory so stale packages cannot inherit the new signing status. The build validates the certificate before building. After resource editing and copying the updater, it signs every `.exe`, `.dll` and `.node` in the application tree. Inno Setup signs the installer and embedded uninstaller through the same signer. Before creating the portable ZIP and checksums, the packager independently rechecks application and installer binaries with both `signtool verify /pa /all /tw` and `Get-AuthenticodeSignature`: signatures must be valid, match the selected certificate and have a timestamp. Any signing or verification error stops packaging. Only this verified path sets `signed: true`; the manifest records per-file hashes and certificate thumbprint.

The ZIP container itself is not Authenticode-signed; it contains the verified signed Windows binaries. Linux `.deb`/`.tar.gz` and macOS `.dmg` remain unsigned. Linux repository signing and Apple Developer ID/notarization require separate identities and integrations. A valid signature also does not guarantee that Microsoft SmartScreen will immediately trust a new publisher.

## Validation boundaries

Source tests cover configuration and refusal of missing/invalid identity settings. Windows CI parses the PowerShell script and checks that a signing request without a certificate fails. A real signing service, timestamp issuance, the embedded uninstaller's runtime signature, an installed release, and hardware-token access must still be checked once the certificate is available. CI candidates must not be described as signed until that run succeeds and its signatures are verified.

# Dependency and installer follow-up — 2026-12-13

This change follows merged Mango IDE PR #6. It addresses the remaining moderate/low npm advisories, the installer localization warnings, and prepares optional Windows signing. It does not install an application on the user's computer or production server.

## Implementation

The root, build and remote graphs retain their pinned upstream commit, frozen lockfiles and exact security-version overrides. The seven-day default release delay remains; exceptions name exact reviewed versions. Audit failures and every reported LOW/MODERATE/HIGH/CRITICAL now block the build. No advisory is suppressed.

The migration updates Octokit, UUID, CSV parsing, Vitest, Hono, query/URI/XML parsers, minimatch, Forge, Terser, protobuf, CSS selectors and remote KaTeX. Application Insights 3 removes the OpenTelemetry 1 dependency, and the upstream reporter now returns its Promise-based flush rather than waiting for a callback the new SDK no longer invokes. Copilot and Microsoft authentication remain excluded from the shipped Mango product.

Legacy callback/synchronous glob consumers use a small local compatibility entry point backed entirely by pinned `glob` 14.0.6. No glob 5–8 implementation is retained. `glob-stream` 6 moves to 8 so its old event-based `Glob` constructor is not needed. This adapter covers the entry points used by the pinned build/test tools; it is not a general emulation of every removed glob API. Ordinary glob, vinyl-fs, rimraf, ASAR and copyfiles contracts are covered by checks. The adapter files are included in the checksummed source overlay and frozen installs.

The 35 English-only Copilot CLI messages are removed from Mango's installer overlay because the Copilot installer component is absent. Update text names Mango IDE, and the Russian PATH option correctly asks for a terminal restart. This is removal of unused messages, not a claim to have translated the excluded Copilot UI.

The Windows log also exposed 103 missing base-message warnings across Korean, Hungarian and the two Chinese variants. Their older vendored language files now match Inno Setup 6.4.1; Traditional Chinese receives five extraction translations and an obsolete argument correction. The Portuguese architecture-message argument is corrected as well. The localization gate now resolves the actual installer language declarations and checks all 266 base-message keys, active custom messages and numeric arguments across 13 languages before the native build. Empty optional compiler messages are allowed. See [translation provenance](../patches/code-oss-installer/README.md).

The [Windows signing pipeline](WINDOWS_SIGNING.md) is prepared for a certificate-store identity on a dedicated runner. No certificate is connected. Current candidates stay unsigned.

## Results

Local and CI results are recorded separately below as they complete. A zero-advisory audit does not establish native application acceptance or a real signature. Galaxy, real Microsoft sign-in, live AI providers and the production server are not part of these checks.

Local checks: 132 source passes / 1 Windows ACL skip; 18 audit/signing-config/report tests; 90 archive/stream tests; 19 earlier and 15 new dependency API checks; build typecheck; clean pinned-upstream overlay apply/replay; 13 installer language files. Root/build/remote audits: 0 LOW/MODERATE/HIGH/CRITICAL. See [local results](checks/2026-12-13-dependencies-installer/local-results.json). Native CI is pending at the time of this report; exact-head results will be recorded on the PR. Actual signing remains untested because no certificate is connected.

Initial Linux native CI caught a directory symlink emitted by glob 14 with `nodir`, which caused EISDIR when packaging the Git extension. The adapter preserves legacy directory-link filtering, and dependency packaging explicitly traverses its pnpm-linked root while excluding nested node_modules. A normal symlink/junction fixture and the real `compile-native-extensions-build` Gulp stage pass locally after the fix. Complete native rerun results are tracked on PR #7.

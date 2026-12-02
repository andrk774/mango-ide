# Security remediation ? 2026-12-02

## Result and scope

The patched Code-OSS source workspace audit now reports **0 CRITICAL, 21 HIGH,
43 moderate and 16 low**, down from 4 CRITICAL, 21 HIGH, 43 moderate and 17 low.
These are audit dependency findings, not a count of unique vulnerabilities.
Mango core's independent dependency audit found no vulnerabilities.

This is a source/build remediation. Existing Windows/Linux release packages were
not rebuilt or replaced in this change. The original critical dependencies were
not found in their packaged manifests in the preceding audit. Neither observation
establishes complete security of the desktop application.

## Updated dependencies

| Dependency | Before | Now |
|---|---|---|
| proxy-addr | 2.0.7 | 2.0.8 |
| shell-quote | 1.10.0 | 1.11.0 |
| cross-spawn, 6.x | 6.0.6 | 6.0.7 |
| cross-spawn, 7.x | 7.0.6 | 7.1.0 |
| serialize-javascript | 7.0.5 | 7.1.3 |

Exact overrides and the regenerated pnpm lockfile are stored in the existing
reviewed patch overlay. Only the two exact cross-spawn security releases bypass
the seven-day minimum release age; the global protection remains enabled.
The patch overlay can be reapplied to the pinned upstream commit.

## Gates and validation

- Native builds now refresh the upstream audit before dependency installation/build;
  CRITICAL findings and scanner/registry/schema errors block the build.
- A daily/push/PR/manual workflow reconstructs the pinned upstream workspace,
  applies the overlay, audits the complete dependency graph and Mango core, scans
  reachable Git history with Gitleaks and uploads reports even when a gate fails.
- HIGH findings are reported explicitly; the upstream gate currently blocks
  CRITICAL. A green gate must not be presented as zero HIGH or full release acceptance.
- Gitleaks suppressions are 27 exact historic commit/path/rule/line fingerprints
  reviewed as public GPG fingerprint or evidence SHA-256 false positives. No broad
  path or rule exclusion is used.
- Core tests: **71 PASS**. Audit gate tests: **5 PASS**. Dependency compatibility:
  **11 checks PASS**. Frozen lockfile installation (scripts disabled), patch replay
  and Actionlint 1.7.12 passed. Full native recompilation was not run.

Evidence: [checks/2026-12-02-remediation](checks/2026-12-02-remediation).
The [original audit](SECURITY_REVIEW_2026-12-02.md) and earlier acceptance evidence
are preserved. Remote checks on commit `501c4e9ed36ddcdae91401a7cab9e8bbf06bc5d6` passed:
[security audit](https://github.com/andrk774/mango-ide/actions/runs/46942710831)
and [source checks on Windows/Linux/macOS](https://github.com/andrk774/mango-ide/actions/runs/46942718013).
These source checks are not native application acceptance. The downloaded security
artifact matched its GitHub SHA-256 and independently confirmed the same counts;
see remote-upstream-gate.json and remote-secrets.json in the evidence directory.

## Remaining work

21 HIGH source-workspace findings and lower-severity findings still need separate
remediation and applicability analysis. They include development and excluded
extension dependencies; that distinction must be verified for each release, not
used as a blanket exclusion. Native Windows/Linux/macOS acceptance and unsigned
release limitations remain as previously documented. Branch-protection settings
were not changed in this task.

# Cline SDK assessment — 2026-12-01

The official SDK documentation names `@cline/sdk`; npm metadata reports 0.2.2,
Apache-2.0, Node >=22. The SDK re-exports `@cline/core@0.2.2`.
The actual core tarball was downloaded with `npm pack @cline/core@0.2.2
--ignore-scripts` into ignored `.runtime/cline` and inspected.

`CoreSessionConfig` exposes hooks, extraTools, execution, extensions and feature
flags (`enableTools`, `enableSpawnAgent`, `enableAgentTeams`). The distribution also
contains host-command, filesystem, MCP, cloud and checkpoint services. A Mango
adapter must prove that only Mango handlers execute, project rules cannot grant
authority, cancellation fences late calls, and no independent paid retries bypass
Mango's ledger. Broad defaults must not be enabled before that proof.

No runtime/license incompatibility was established. The narrower
`@cline/agents@0.2.2` adapter was implemented and tested with custom model/tool
handlers. A dependency-security blocker was then discovered: 9 audit findings
remained after compatible remediation, and the published SDK embeds an affected
Zod version. See `packages/core/evaluation/README.md` and its retained evidence.
The production runtime uses the bounded dependency-free loop with the same
contract; the SDK adapter/dependencies are evaluation-only material.

Registry integrity for `@cline/sdk@0.2.2`:
`sha512-vrjoGLeMRkECdH/gHPlB2QQ1zFM/86s5pSITN7CoRvmdA448Wc7haANwiWddTjFXm1qjmtaCqlnzMvGtLrkbIQ==`.
Core package SHA-1 from npm pack: `494562088d3aded0425dcb7e1e2fac0471c74c1d`.
Neither SDK package is distributed in the current extension artifact. The
evaluation adapter lives at `packages/core/evaluation/cline-adapter.cjs`.
Final Code-OSS/Electron supply-chain review remains separate and unfinished.

Sources: https://docs.cline.bot/sdk/overview and npm registry package manifests;
actual inspected declarations: `dist/types/config.d.ts` and `dist/index.d.ts`.

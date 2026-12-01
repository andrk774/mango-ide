# Cline SDK evaluation — not distributed

Evaluated 2026-12-01: `@cline/agents` 0.2.2, Node >=22, Apache-2.0. `AgentRuntime` accepts a custom model and explicit tools; it can operate without native shell/file tools or provider-executed tools. The adapter test really instantiates the installed SDK and completes a read-tool/model cycle. No fake incompatibility is claimed.

Blocking finding: installed dependency audit has **9 findings (2 critical, 6 high, 1 moderate)**. `npm audit fix --ignore-scripts` with compatible ranges leaves all nine. `@opencode-ai/sdk` pins cross-spawn 7.0.6; `dify-ai-provider` depends on Zod 3 and old Undici. The published `@cline/agents/dist/index.js` also contains bundled `major:4,minor:6,patch:5`, so pruning external unused providers would not alone remove the vulnerable embedded Zod. Blind major upgrades or editing minified security code are not accepted remediation.

Evidence: root `evidence/core-audit-before.json` and `evidence/cline-bundle-inspection.json`. Relevant advisories:

- https://github.com/advisories/GHSA-ghv9-86vm-4v8m (cross-spawn Windows command injection)
- https://github.com/advisories/GHSA-mrhx-c7xc-m3w5 (Zod constrained collection memory exhaustion)
- Full dependency paths and advisories are in the retained audit report.

The creation spec permits a minimal core with the same contract when a concrete blocking issue exists. Production therefore uses `../bounded-loop.cjs`; the SDK adapter/lock/node_modules in this directory are evaluation-only and excluded from product packaging. To reconsider: obtain or reproducibly rebuild a patched SDK, review bundled dependency versions, repeat audit and adapter/policy/Stop/budget tests, then explicitly change the selected engine. A clean audit of the dependency-free Mango package does not establish Code-OSS/Electron or the complete product's security.

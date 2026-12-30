'use strict';
// Inspect files/manifests only. Never load application modules or contact services.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const normalize = value => value.replaceAll('\\', '/').replace(/^\/+/, '');
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json = text => JSON.parse(text.toString('utf8').replace(/^\uFEFF/, ''));

function applicationRoot(application) {
  const direct = path.join(application, 'resources', 'app');
  if (fs.existsSync(path.join(direct, 'product.json'))) return direct;
  if (fs.existsSync(path.join(application, 'product.json'))) return application;

  // gulp places a single .app bundle under VSCode-darwin-arm64.
  const bundles = fs.readdirSync(application, { withFileTypes: true })
    .filter(entry => entry.name.endsWith('.app'));
  if (bundles.length !== 1 || !bundles[0].isDirectory()) {
    throw Error('Expected resources/app, a resource directory or one macOS application bundle');
  }
  let app = path.join(application, bundles[0].name);
  for (const directory of ['Contents', 'Resources', 'app']) {
    app = path.join(app, directory);
    if (!fs.lstatSync(app).isDirectory()) throw Error('Unexpected macOS app directory');
  }
  if (!fs.lstatSync(path.join(app, 'product.json')).isFile()) throw Error('Expected product metadata');
  return app;
}

function inspect(application, auditFile) {
  application = fs.realpathSync(application);
  const app = applicationRoot(application);
  const paths = [];
  const manifests = [];
  const errors = [];
  const archives = [];
  function addManifest(location, content) {
    try {
      const value = json(content);
      if (typeof value.name === 'string' && typeof value.version === 'string') {
        manifests.push({ path: location, name: value.name, version: value.version, publisher: value.publisher || undefined });
      }
    } catch (error) { errors.push({ path: location, error: 'Invalid package manifest: ' + error.message }); }
  }
  function walk(directory, base = app, prefix = '') {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      const relative = prefix + normalize(path.relative(base, full));
      if (entry.isSymbolicLink()) { errors.push({ path: relative, error: 'Unexpected filesystem link in packaged app' }); continue; }
      paths.push(relative);
      if (entry.isDirectory()) walk(full, base, prefix);
      else if (entry.isFile()) {
        if (entry.name === 'package.json') addManifest(relative, fs.readFileSync(full));
        if (entry.name.endsWith('.asar')) archives.push({ full, relative });
      }
    }
  }
  walk(app);
  const outerDirectories = [];
  if (application !== app) {
    // Only distribution-owned launcher/helper directories; never inspect portable data or profiles.
    for (const name of ['bin', 'tools']) {
      const directory = path.join(application, name);
      if (!fs.existsSync(directory)) continue;
      if (fs.lstatSync(directory).isSymbolicLink()) {
        errors.push({ path: '@application/' + name, error: 'Unexpected link in distribution launcher/helper directory' });
        continue;
      }
      if (fs.statSync(directory).isDirectory()) {
        outerDirectories.push(name);
        walk(directory, application, '@application/');
      }
    }
  }
  if (archives.length) {
    const asar = require(require.resolve('asar', { paths: [path.join(root, 'vendor', 'code-oss')] }));
    for (const archive of archives) {
      for (const archivePath of asar.listPackage(archive.full)) {
        const member = normalize(archivePath);
        const location = archive.relative + '!/' + member;
        paths.push(location);
        if (member.endsWith('/package.json') || member === 'package.json') {
          // asar 3 requires native separators for nested paths on Windows.
          try { addManifest(location, asar.extractFile(archive.full, member.split('/').join(path.sep))); }
          catch (error) { errors.push({ path: location, error: 'Unreadable ASAR manifest: ' + error.message }); }
        }
      }
    }
  }
  const extensions = fs.readdirSync(path.join(app, 'extensions'), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const findings = new Map();
  function forbidden(rule, location) { findings.set(rule + '\0' + location, { rule, path: location }); }
  for (const location of paths) {
    const lower = location.toLowerCase();
    let match;
    if ((match = lower.match(/(?:^|\/)extensions\/(microsoft-authentication|copilot|github\.copilot(?:-chat)?)(?:\/|$)/))) {
      forbidden('removed-extension', 'extensions/' + match[1]);
    }
    if ((match = lower.match(/(?:^|\/)(@microsoft\/copilot-sdk(?:-[^/]+)?|@github\/copilot(?:-[^/]+)?|@vscode\/copilot-api)(?:\/|$)/))) {
      forbidden('copilot-package', match[1]);
    }
    if ((match = lower.match(/(?:^|\/)(@microsoft\/dev-tunnels[^/]*|@vscode\/dev-tunnels-ssh)(?:\/|$)/))) {
      forbidden('microsoft-dev-tunnels-package', match[1]);
    }
    if ((match = lower.match(/(?:^|\/)(@azure\/msal[^/]*)(?:\/|$)/))) forbidden('microsoft-auth-package', match[1]);
    if ((match = lower.match(/(?:^|\/)(copilot-runtime(?:\.exe)?|copilot\.exe|msal-node-runtime\.node|msalruntime\.dll|oneauthinterop\.dll)$/))) {
      forbidden('copilot-or-microsoft-auth-native-payload', location);
    }
    if (/(?:^|\/)copilot(?:\.(?:sh|cmd|bat|ps1|exe))?$/.test(lower) || /(?:^|\/)copilot-shim(?:\/|$)/.test(lower)) {
      forbidden('copilot-launcher', location);
    }
  }
  for (const manifest of manifests) {
    if (/^(@microsoft\/copilot-sdk(?:-|$)|@github\/copilot(?:-|$)|@vscode\/copilot-api$)/i.test(manifest.name)) {
      forbidden('copilot-package-manifest', manifest.path);
    }
    if (/^@azure\/msal/i.test(manifest.name)) forbidden('microsoft-auth-package-manifest', manifest.path);
    if (/^(?:@microsoft\/dev-tunnels|@vscode\/dev-tunnels-ssh$)/i.test(manifest.name)) {
      forbidden('microsoft-dev-tunnels-package-manifest', manifest.path);
    }
  }
  const requiredExtensions = ['github', 'github-authentication', 'git', 'mango'];
  const missing = requiredExtensions.filter(name => !extensions.includes(name));
  const preservedExtensions = requiredExtensions.filter(name => extensions.includes(name));
  const product = json(fs.readFileSync(path.join(app, 'product.json')));
  const applicationManifest = json(fs.readFileSync(path.join(app, 'package.json')));
  const removedDependency = /^(?:@microsoft\/copilot-sdk(?:-|$)|@github\/copilot(?:-|$)|@vscode\/copilot-api$|@azure\/msal|@microsoft\/dev-tunnels|@vscode\/dev-tunnels-ssh$)/i;
  for (const section of ['dependencies', 'optionalDependencies']) {
    for (const [name, specifier] of Object.entries(applicationManifest[section] || {})) {
      const alias = typeof specifier === 'string' ? specifier.match(/^npm:(@[^/]+\/[^@]+|[^@]+)(?:@.*)?$/)?.[1] : undefined;
      if (removedDependency.test(name) || (alias && removedDependency.test(alias))) {
        forbidden('removed-dependency-declaration', 'package.json#' + section + '/' + name);
      }
    }
  }
  for (const [filename, value] of [['package.json', applicationManifest], ['product.json', product]]) {
    for (const field of ['copilotRuntimeVersion', 'copilotVersions']) {
      if (Object.hasOwn(value, field)) forbidden('copilot-product-metadata', filename + '#' + field);
    }
  }
  const report = {
    timestamp: new Date().toISOString(), application, app,
    scope: 'Packaged loose files, ASAR inventory, final dependency declarations, and distribution bin/tools when passed an application root; excludes data/profiles. Not proof that every upstream Copilot symbol is removed or a runtime network audit',
    policy: { requiredExtensions, removedExtensions: ['microsoft-authentication', 'copilot'],
      removedPackageFamilies: ['@microsoft/copilot-sdk*', '@github/copilot*', '@vscode/copilot-api', '@azure/msal*', '@microsoft/dev-tunnels*', '@vscode/dev-tunnels-ssh'],
      retained: ['Code-OSS foundation and licensing', 'GitHub and Git', 'inno_updater.exe and Microsoft C++ runtime support'] },
    status: findings.size || missing.length || errors.length ? 'FAIL' : 'PASS',
    preservedExtensions, missingExtensions: missing,
    forbidden: [...findings.values()].sort((a, b) => a.rule.localeCompare(b.rule) || a.path.localeCompare(b.path)),
    errors, extensions, inspectedPaths: paths.length, outerDirectories,
    archives: archives.map(archive => ({ path: archive.relative, sha256: sha256(archive.full) })),
    product: { nameLong: product.nameLong, enableTelemetry: product.enableTelemetry, hasDefaultChatAgent: !!product.defaultChatAgent },
    manifests: manifests.sort((a, b) => a.path.localeCompare(b.path))
  };
  if (auditFile) {
    const audit = json(fs.readFileSync(auditFile));
    report.audit = {
      path: path.resolve(auditFile), sha256: sha256(auditFile), workspaceMetadata: audit.metadata,
      scope: 'Upstream workspace production audit includes excluded extensions and test workspaces. Exact manifest name/version presence does not establish exploitability; bundled candidates need source-map/code-path analysis.',
      highCritical: Object.values(audit.advisories || {}).filter(a => ['high', 'critical'].includes(a.severity)).map(a => {
        const versions = [...new Set((a.findings || []).map(f => f.version))];
        const sourcePaths = (a.findings || []).flatMap(f => f.paths || []);
        const exactManifestMatches = manifests.filter(m => m.name === a.module_name && versions.includes(m.version));
        const candidates = [...new Set(sourcePaths.map(p => p.match(/^extensions__([^>]+)>/)?.[1])
          .filter(name => name && extensions.includes(name)))];
        const excludedSourcePaths = sourcePaths.filter(p => /^extensions__copilot(?:__|>)|^test__|^\.vscode__/.test(p));
        return { id: a.id, module: a.module_name, severity: a.severity, title: a.title, url: a.url,
          versions, patchedVersions: a.patched_versions, exactManifestMatches,
          bundledExtensionCandidates: candidates, excludedSourcePaths,
          assessment: exactManifestMatches.length ? 'Affected version present in final package manifest; exploitability untested'
            : candidates.length ? 'Candidate in a shipped extension bundle; inspect bundle before claiming installed finding'
            : excludedSourcePaths.length === sourcePaths.length ? 'All reported paths are excluded extension or test workspaces'
            : 'Not established in package by manifest inventory; further bundle analysis required' };
      })
    };
  }
  return report;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const take = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
  const application = take('--app');
  if (!application) { console.error('Usage: node scripts/check-package-components.cjs --app <application or resources/app> [--out report.json] [--audit upstream-audit.json] [--expect-fail]'); process.exitCode = 2; }
  else {
    try {
      const report = inspect(path.resolve(application), take('--audit'));
      report.expectedFailureSnapshot = args.includes('--expect-fail');
      if (take('--out')) fs.writeFileSync(path.resolve(take('--out')), JSON.stringify(report, null, 2) + '\n');
      console.log(JSON.stringify({ status: report.status, expectedFailureSnapshot: report.expectedFailureSnapshot,
        preservedExtensions: report.preservedExtensions, missingExtensions: report.missingExtensions,
        forbiddenCount: report.forbidden.length, inventoryErrors: report.errors.length,
        inspectedPaths: report.inspectedPaths, report: take('--out') || null }));
      process.exitCode = report.expectedFailureSnapshot ? (report.status === 'FAIL' ? 0 : 1) : (report.status === 'PASS' ? 0 : 1);
    } catch (error) { console.error(error.message); process.exitCode = 2; }
  }
}
module.exports = { inspect, applicationRoot };

'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {inspect}=require('./check-package-components.cjs');
function check(application,auditFile){
 const inventory=inspect(application);
 const audit=JSON.parse(fs.readFileSync(auditFile,'utf8').replace(/^\uFEFF/,''));
 const findings=Object.values(audit.advisories||{}).map(advisory=>{
  const versions=[...new Set((advisory.findings||[]).map(f=>f.version))];
  const paths=(advisory.findings||[]).flatMap(f=>f.paths||[]);
  const installed=inventory.manifests.filter(m=>m.name===advisory.module_name&&versions.includes(m.version));
  const bundledExtensionCandidates=[...new Set(paths.map(p=>p.match(/^extensions__([^>]+)>/)?.[1]).filter(p=>p&&inventory.extensions.includes(p)))];
  return {id:advisory.id,module:advisory.module_name,severity:advisory.severity,url:advisory.url,affectedVersions:versions,patchedVersions:advisory.patched_versions,installed,bundledExtensionCandidates,sourcePaths:paths};
 });
 const remaining=findings.filter(f=>f.installed.length||f.bundledExtensionCandidates.length);
 return {timestamp:new Date().toISOString(),application:path.resolve(application),status:inventory.status==='PASS'&&!remaining.length?'PASS':'FAIL',componentStatus:inventory.status,auditFile:path.resolve(auditFile),auditSha256:crypto.createHash('sha256').update(fs.readFileSync(auditFile)).digest('hex'),workspaceAuditMetadata:audit.metadata,remaining,allFindings:findings,scope:'All severities from the recorded production-workspace audit compared with packaged manifest versions and retained bundled-extension paths. Missing manifest matches do not prove absence of arbitrary vendored code; not a complete supply-chain or exploitability audit.'};
}
if(require.main===module){const args=process.argv.slice(2),take=flag=>args[args.indexOf(flag)+1];try{if(!args.includes('--app')||!args.includes('--audit'))throw Error('Usage: --app <distribution> --audit <pnpm-audit.json> [--out report.json]');const report=check(take('--app'),take('--audit'));if(args.includes('--out'))fs.writeFileSync(take('--out'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,componentStatus:report.componentStatus,remainingFindings:report.remaining.length,remainingModules:[...new Set(report.remaining.map(f=>f.module))]}));process.exitCode=report.status==='PASS'?0:1;}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={check};

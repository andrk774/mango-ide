'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
function assess(report){
  if(!report || report.error || !report.metadata || !report.metadata.vulnerabilities || !report.advisories || typeof report.advisories!=='object')throw Error('Invalid/incomplete pnpm audit response');
  const counts=report.metadata.vulnerabilities;
  for(const key of ['critical','high','moderate','low'])if(!Number.isInteger(counts[key])||counts[key]<0)throw Error('Invalid audit count: '+key);
  const critical=Object.values(report.advisories).filter(a=>a.severity==='critical');
  return {passed:counts.critical===0&&critical.length===0,counts,critical:critical.map(a=>({module:a.module_name,url:a.url}))};
}
function run(root=path.resolve(__dirname,'..')){
  const out=path.join(root,'security-reports');fs.mkdirSync(out,{recursive:true});
  const result=cp.spawnSync(process.execPath,[path.join(root,'.runtime/build-tools/node_modules/pnpm/bin/pnpm.mjs'),'audit','--json'],{cwd:path.join(root,'vendor/code-oss'),encoding:'utf8',timeout:180000,maxBuffer:20*1024*1024});
  fs.writeFileSync(path.join(out,'upstream-audit.json'),result.stdout||'');
  if(result.error||result.signal||![0,1].includes(result.status))throw Error('Audit execution failed: '+(result.error?.message||result.stderr||result.status));
  const assessment=assess(JSON.parse(result.stdout));
  fs.writeFileSync(path.join(out,'upstream-gate.json'),JSON.stringify({checkedAt:new Date().toISOString(),...assessment,scope:'Entire upstream workspace, all dependencies; CRITICAL blocks. HIGH remains visible. Not native release acceptance.'},null,2)+'\n');
  console.log(JSON.stringify(assessment));
  if(!assessment.passed)throw Error('Critical upstream dependency vulnerabilities block the build');
  return assessment;
}
module.exports={assess,run};
if(require.main===module){try{run();}catch(e){console.error(e.message);process.exitCode=1;}}

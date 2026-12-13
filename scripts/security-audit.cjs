'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
function assess(report){
  if(!report || report.error || !report.metadata || !report.metadata.vulnerabilities || !report.advisories || typeof report.advisories!=='object')throw Error('Invalid/incomplete pnpm audit response');
  const counts=report.metadata.vulnerabilities;
  for(const key of ['critical','high','moderate','low'])if(!Number.isInteger(counts[key])||counts[key]<0)throw Error('Invalid audit count: '+key);
  const blocking=Object.values(report.advisories).filter(a=>['critical','high','moderate','low'].includes(a.severity));
  return {passed:['critical','high','moderate','low'].every(key=>counts[key]===0)&&blocking.length===0,counts,blocking:blocking.map(a=>({severity:a.severity,module:a.module_name,url:a.url}))};
}
function run(root=path.resolve(__dirname,'..'),execute=cp.spawnSync){
  const out=path.join(root,'security-reports');fs.mkdirSync(out,{recursive:true});
  const scopes={};
  for(const folder of ['', 'build', 'remote']){
    const name=folder||'root',prefix=folder?folder+'-upstream':'upstream';
    const result=execute(process.execPath,[path.join(root,'.runtime/build-tools/node_modules/pnpm/bin/pnpm.mjs'),'audit','--json'],{cwd:path.join(root,'vendor/code-oss',folder),encoding:'utf8',timeout:180000,maxBuffer:20*1024*1024});
    fs.writeFileSync(path.join(out,prefix+'-audit.json'),result.stdout||'');
    if(result.error||result.signal||![0,1].includes(result.status))throw Error('Audit execution failed ('+name+'): '+(result.error?.message||result.stderr||result.status));
    scopes[name]=assess(JSON.parse(result.stdout));
    fs.writeFileSync(path.join(out,prefix+'-gate.json'),JSON.stringify({checkedAt:new Date().toISOString(),...scopes[name],scope:name+' install root, all dependencies; LOW, MODERATE, HIGH and CRITICAL block. Not native release acceptance.'},null,2)+'\n');
  }
  const assessment={passed:Object.values(scopes).every(scope=>scope.passed),scopes};
  fs.writeFileSync(path.join(out,'all-upstream-gates.json'),JSON.stringify({checkedAt:new Date().toISOString(),...assessment},null,2)+'\n');
  console.log(JSON.stringify(assessment));
  if(!assessment.passed)throw Error('Upstream dependency vulnerabilities (low through critical) block the build');
  return assessment;
}
module.exports={assess,run};
if(require.main===module){try{run();}catch(e){console.error(e.message);process.exitCode=1;}}

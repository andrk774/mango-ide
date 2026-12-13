'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {assess,run}=require('./security-audit.cjs');
const report=()=>({metadata:{vulnerabilities:{critical:0,high:0,moderate:0,low:0}},advisories:{}});
test('malformed/network-error responses cannot pass',()=>{for(const value of [{},{error:'registry unavailable'}, {metadata:{vulnerabilities:{}}}])assert.throws(()=>assess(value));});
test('critical metadata blocks even without advisory details',()=>{const r=report();r.metadata.vulnerabilities.critical=1;assert.equal(assess(r).passed,false);});
test('critical advisory blocks even if count is inconsistent',()=>{const r=report();r.advisories.x={severity:'critical',module_name:'example'};assert.equal(assess(r).passed,false);});
test('negative or string counts cannot pass',()=>{for(const count of [-1,'0']){const r=report();r.metadata.vulnerabilities.critical=count;assert.throws(()=>assess(r));}});
test('high metadata and advisory each independently block',()=>{
  const metadata=report();metadata.metadata.vulnerabilities.high=1;
  const advisory=report();advisory.advisories.x={severity:'high',module_name:'example'};
  assert.deepEqual([assess(metadata).passed,assess(advisory).passed,assess(report()).passed],[false,false,true]);
});
test('all three install roots are audited and a build-only HIGH fails',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mango-audit-test-')),calls=[];
  try{
    assert.throws(()=>run(root,(_command,_args,options)=>{
      const folder=path.basename(options.cwd);calls.push(folder);const r=report();
      if(folder==='build')r.metadata.vulnerabilities.high=1;
      return {status:folder==='build'?1:0,stdout:JSON.stringify(r)};
    }),/low through critical/);
    const saved=JSON.parse(fs.readFileSync(path.join(root,'security-reports/all-upstream-gates.json')));
    assert.deepEqual({calls,passed:saved.passed,build:saved.scopes.build.counts.high},{calls:['code-oss','build','remote'],passed:false,build:1});
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('low and moderate metadata or advisories also block independently',()=>{
  for(const severity of ['low','moderate']){
    const metadata=report();metadata.metadata.vulnerabilities[severity]=1;
    const advisory=report();advisory.advisories.x={severity,module_name:'example'};
    assert.deepEqual([assess(metadata).passed,assess(advisory).passed],[false,false]);
  }
});

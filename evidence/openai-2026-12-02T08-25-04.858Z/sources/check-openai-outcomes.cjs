'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {DockerExecutor}=require('../packages/core/index.cjs');
const root=path.resolve(__dirname,'..'),runId='openai-2026-12-02T08-25-04.858Z';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
 const manifest=JSON.parse(await fs.readFile(path.join(root,'fixtures/manifest.json'),'utf8'));
 const executor=new DockerExecutor({docker:process.env.DOCKER_BIN,stateDirectory:path.join(root,'.runtime/openai-tests/checks'),images:{typescript:'node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f',python:'python@sha256:593bd06efe90efa80dc4eee3948be7c0fde4134606dd40d8dd8dbcade98e669c'}});
 for(const f of manifest.files)if(hash(await fs.readFile(path.join(root,'fixtures',f.path)))!==f.sha256)throw Error('Original fixture changed');
 const report={runId,checkedAt:new Date().toISOString(),apiRequests:0,scope:'Read-only Docker checks of retained model outputs after call-limit errors; original attempt statuses remain FAIL',originalFixturesUnchanged:true,attempts:[]};
 for(const language of ['typescript','python'])for(let attempt=1;attempt<=3;attempt++){
  const suffix=language==='typescript'?'ts':'py',prefix='fixture-'+suffix+'/',work=path.join(root,'.runtime',runId,language+'-'+attempt),changedFiles=[];
  for(const f of manifest.files.filter(f=>f.path.startsWith(prefix))){const relative=f.path.slice(prefix.length);if(hash(await fs.readFile(path.join(work,relative)))!==f.sha256)changedFiles.push(relative);}
  const protectedFilesUnchanged=changedFiles.every(f=>f.endsWith('.'+suffix)&&!f.startsWith('test_'));
  if(!protectedFilesUnchanged)throw Error('A protected fixture file changed');
  const ci=await executor.run({root:work,language,command:language==='typescript'?['node','--test','test_checkout.ts']:['python','-m','unittest','-v']});
  report.attempts.push({language,attempt,changedFiles,protectedFilesUnchanged,ci});
 }
 await fs.writeFile(path.join(root,'evidence',runId,'post-run-checks.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report.attempts.map(a=>({language:a.language,attempt:a.attempt,changedFiles:a.changedFiles,passed:a.ci.passed,exitCode:a.ci.exitCode})),null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});

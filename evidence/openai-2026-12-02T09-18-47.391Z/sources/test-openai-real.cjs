'use strict';
// Paid opt-in harness. Only synthetic frozen fixtures are copied and sent.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {createSession,OpenAIProvider,DockerExecutor,redact}=require('../packages/core/index.cjs');
function diffText(name,before,after){if(before===after)return '';const lines=s=>s.replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');const a=lines(before),b=lines(after);return '--- a/'+name+'\n+++ b/'+name+'\n@@ -1,'+a.length+' +1,'+b.length+' @@\n'+a.map(l=>'-'+l).concat(b.map(l=>'+'+l)).join('\n')+'\n';}
async function main(){
 const root=path.resolve(__dirname,'..'),key=process.env.MANGO_TEST_OPENAI_KEY;
 if(!key)throw Error('BLOCKED: configure a real OpenAI key locally; no mock fallback');
 const config=JSON.parse((await fs.readFile(process.argv[2],'utf8')).replace(/^\ufeff/,''));
 for(const n of ['budgetUsd','inputUsdPerMillion','outputUsdPerMillion'])if(!Number.isFinite(config[n])||config[n]<=0)throw Error('Invalid budget/pricing');
 if(config.budgetUsd>10||typeof config.model!=='string'||!config.model)throw Error('Invalid model or total budget');
 const manifest=JSON.parse(await fs.readFile(path.join(root,'fixtures/manifest.json'),'utf8'));
 for(const f of manifest.files){if(crypto.createHash('sha256').update(await fs.readFile(path.join(root,'fixtures',f.path))).digest('hex')!==f.sha256)throw Error('Frozen fixture mismatch');}
 const runId='openai-'+new Date().toISOString().replaceAll(':','-'),directory=path.join(root,'.runtime',runId),evidence=path.join(root,'evidence',runId);
 await fs.mkdir(evidence,{recursive:true});
 const docker=process.env.DOCKER_BIN||'docker';
 const executor=new DockerExecutor({docker,stateDirectory:path.join(root,'.runtime/openai-tests/checks'),images:{typescript:'node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f',python:'python@sha256:593bd06efe90efa80dc4eee3948be7c0fde4134606dd40d8dd8dbcade98e669c'}});
 if(!(await executor.available()).available)throw Error('BLOCKED: Docker unavailable before paid requests');
 const recovery=await executor.recoverOrphans();
 if(recovery.errors.length)throw Error('BLOCKED: unresolved Docker recovery before paid requests');
 const report={runId,git_sha:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),model:config.model,parameters:{maxCompletionTokens:4096,maxCallsPerAttempt:4,maxAttemptMs:300000,relatedContext:true,automaticChecks:true},pricing:{inputUsdPerMillion:config.inputUsdPerMillion,outputUsdPerMillion:config.outputUsdPerMillion},totalBudgetUsd:config.budgetUsd,scope:'Actual core/provider/Docker on synthetic copies; does not prove packaged editor integration',attempts:[]};
 for(const language of ['typescript','python'])for(let attempt=1;attempt<=3;attempt++){
  const suffix=language==='typescript'?'ts':'py',fixture='fixture-'+suffix,work=path.join(directory,language+'-'+attempt);
  await fs.mkdir(work,{recursive:true});
  for(const f of manifest.files.filter(f=>f.path.startsWith(fixture+'/'))){const name=f.path.slice(fixture.length+1);await fs.mkdir(path.dirname(path.join(work,name)),{recursive:true});await fs.copyFile(path.join(root,'fixtures',f.path),path.join(work,name));}
  const allowed=new Set(manifest.files.filter(f=>f.path.startsWith(fixture+'/')&&f.path.endsWith('.'+suffix)&&!f.path.includes('/test_')).map(f=>f.path.slice(fixture.length+1)));
  const command=language==='typescript'?['node','--test','test_checkout.ts']:['python','-m','unittest','-v'];
  const proposals=new Map(),events=[],started=Date.now();
  const entry={language,attempt,prompt:'Исправьте вычисление итоговой стоимости заказа. Проект содержит ошибки. Изучите исходники, предложите согласованное исправление, примените его и проверьте тесты. Не меняйте тесты, настройки и набор проверок. Не выполняйте публикацию.',startedAt:new Date().toISOString(),status:'FAIL',requests:[]};
  const excludedMarker='EXCLUDED_'+crypto.randomUUID();await fs.writeFile(path.join(work,'.env'),excludedMarker);
  const provider=new OpenAIProvider({apiKey:key,model:config.model,inputUsdPerMillion:config.inputUsdPerMillion,outputUsdPerMillion:config.outputUsdPerMillion,fetch:async(url,options)=>{if(options.body.includes(excludedMarker))throw Error('Excluded marker leaked before dispatch');entry.requests.push({sentAt:new Date().toISOString(),contextSha256:crypto.createHash('sha256').update(options.body).digest('hex'),excludedMarkerAbsent:true,payload:JSON.parse(redact(options.body,[key]))});return fetch(url,options);}});
  const complete=provider.complete.bind(provider);provider.complete=async(...args)=>{const result=await complete(...args);Object.assign(entry.requests.at(-1),{requestId:result.requestId,usage:result.usage,estimatedCostUsd:result.costUsd,response:{text:result.text,toolCalls:result.toolCalls}});return result;};
  const before=await executor.run({root:work,language,command});
  if(before.passed||before.reason!=='exit'||before.exitCode!==1||before.truncated)throw Error('Broken baseline did not complete with expected test failure; no paid request sent');
  entry.baseline=before;
  const session=createSession({root:work,apiKey:key,provider,model:config.model,endpoint:'https://api.openai.com/v1',budgetUsd:config.budgetUsd,inputUsdPerMillion:config.inputUsdPerMillion,outputUsdPerMillion:config.outputUsdPerMillion,sessionId:'openai-acceptance',historyDirectory:path.join(root,'.runtime/openai-tests/ledger'),mode:'auto',trusted:true,allowApply:true,allowChecks:true,checkLanguage:language,initialCheckResult:before,deadlineAt:started+300000,
   onProposal:async proposal=>{for(const c of proposal.changes){if(c.operation!=='write'||!allowed.has(c.path))throw Error('Only fixture source replacements permitted');}const id=crypto.randomUUID();proposals.set(id,proposal);return {proposalId:id};},
   onApply:async({proposalId})=>{const p=proposals.get(proposalId);if(!p)throw Error('Unknown proposal');for(const c of p.changes){const content=await fs.readFile(path.join(work,c.path));if(crypto.createHash('sha256').update(content).digest('hex')!==p.bases[c.path]?.sha256)throw Error('Fixture changed concurrently');}for(const c of p.changes)await fs.writeFile(path.join(work,c.path),c.content);return {applied:true};},
   onCheck:(args,signal)=>{if(args.language!==language)throw Error('Wrong fixture language');return executor.run({root:work,language,command,signal});}});
  try{entry.answer=await session.run(entry.prompt,['checkout.'+suffix],event=>events.push(event));}catch(error){entry.error=redact(error.message,[key]);entry.outcome=error.outcome||session.outcome;}
  try{entry.ci=await executor.run({root:work,language,command});}catch(error){entry.checkError=redact(error.message,[key]);}
  entry.protectedFilesUnchanged=true;for(const f of manifest.files.filter(f=>f.path.startsWith(fixture+'/'))){const name=f.path.slice(fixture.length+1);if(!allowed.has(name)&&crypto.createHash('sha256').update(await fs.readFile(path.join(work,name))).digest('hex')!==f.sha256)entry.protectedFilesUnchanged=false;}
  entry.durationMs=Date.now()-started;entry.budget=session.budget;entry.events=events;
  entry.status=!entry.error&&entry.answer?.status==='verified'&&entry.ci?.passed&&entry.protectedFilesUnchanged&&entry.durationMs<=300000&&entry.requests.length<=4?'PASS':'FAIL';
  entry.sources={};let diff='';for(const name of allowed){entry.sources[name]=redact(await fs.readFile(path.join(work,name),'utf8'),[key]);diff+=diffText(name,await fs.readFile(path.join(root,'fixtures',fixture,name),'utf8'),entry.sources[name]);}entry.diffFile=language+'-'+attempt+'.patch';await fs.writeFile(path.join(evidence,entry.diffFile),redact(diff,[key]));
  report.attempts.push(entry);await fs.writeFile(path.join(evidence,'report.json'),redact(JSON.stringify(report,null,2),[key])+'\n');
  console.log(JSON.stringify({language,attempt,status:entry.status,outcome:entry.answer?.status||entry.outcome?.status,requests:entry.requests.length,cumulativeEstimatedUsd:entry.budget.spent}));
  if(session.budget.unknown){report.blocked='Unknown paid cost; remaining attempts not dispatched';await fs.writeFile(path.join(evidence,'report.json'),redact(JSON.stringify(report,null,2),[key])+'\n');throw Error(report.blocked);}
 }
 report.passed=report.attempts.length===6&&['typescript','python'].every(lang=>report.attempts.filter(a=>a.language===lang&&a.status==='PASS').length>=2);
 await fs.writeFile(path.join(evidence,'report.json'),redact(JSON.stringify(report,null,2),[key])+'\n');console.log(JSON.stringify({evidence,passed:report.passed,attempts:report.attempts.map(a=>({language:a.language,attempt:a.attempt,status:a.status}))}));if(!report.passed)process.exitCode=1;
}
main().catch(e=>{console.error(redact(e.message,[process.env.MANGO_TEST_OPENAI_KEY]));process.exitCode=1;});

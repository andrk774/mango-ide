'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createSession,Workspace}=require('../index.cjs');
const {ResponsesProvider}=require('../responses-provider.cjs');
const {readRules}=require('../project-rules.cjs');
const config={apiKey:'synthetic-only-key',model:'test-model',inputUsdPerMillion:1,outputUsdPerMillion:1};
const reply=output=>new Response(JSON.stringify({id:'fixture-response',model:'test-model',status:'completed',output,usage:{input_tokens:10,output_tokens:5,total_tokens:15}}));
async function directory(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-responses-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('Responses preserves opaque reasoning and function call IDs across the actual bounded loop',async t=>{
  const root=await directory(t);await fs.writeFile(path.join(root,'app.js'),'hello');const payloads=[];
  const output=[{id:'r1',type:'reasoning',summary:[],encrypted_content:'opaque-test-data'},{id:'fc1',type:'function_call',call_id:'call-1',name:'read_file',arguments:'{"path":"app.js"}',status:'completed'}];
  const session=createSession({...config,root,trusted:true,budgetUsd:1,providerKind:'responses',fetch:async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(options.redirect,'error');payloads.push(JSON.parse(options.body));
    return payloads.length===1?reply(output):reply([{id:'m1',role:'assistant',type:'message',status:'completed',content:[{type:'output_text',text:'Read app.js',annotations:[]}]}]);
  }});
  const result=await session.run('Read the file');assert.equal(result.status,'completed');assert.equal(result.steps,2);
  assert.equal(payloads[0].store,false);assert.deepEqual(payloads[0].include,['reasoning.encrypted_content']);
  assert(payloads[0].tools.every(t=>t.type==='function'&&t.name&&t.strict));
  assert.deepEqual(payloads[1].input.filter(x=>x.type==='reasoning'||x.type==='function_call'),output);
  const tool=payloads[1].input.find(x=>x.type==='function_call_output');assert.equal(tool.call_id,'call-1');assert.equal(JSON.parse(tool.output).text,'hello');
  assert.equal(session.budget.spent,.00003);
});
test('Responses missing usage remains unknown; incomplete and unsupported tools are rejected without retries',async()=>{
  let calls=0,value={status:'completed',output:[{role:'assistant',type:'message',status:'completed',content:[{type:'output_text',text:'ok'}]}]};
  const provider=new ResponsesProvider({...config,fetch:async()=>{calls++;return new Response(JSON.stringify(value));}});
  assert.equal((await provider.complete([],[])).costUsd,null);
  value={status:'incomplete',output:[]};await assert.rejects(provider.complete([],[]),/incomplete/);
  value={status:'completed',output:[{type:'web_search_call'}]};await assert.rejects(provider.complete([],[]),/Unsupported/);assert.equal(calls,3);
});
test('Responses stop interrupts before transport and never starts a retry',async()=>{
  let calls=0;const controller=new AbortController();controller.abort();const provider=new ResponsesProvider({...config,fetch:async()=>{calls++;return reply([]);}});
  await assert.rejects(provider.complete([],[],{signal:controller.signal}));assert.equal(calls,0);
});
test('selected rules use current buffers, record their text hash and are immutable to proposals',async t=>{
  const root=await directory(t);await fs.writeFile(path.join(root,'AGENTS.md'),'Disk rules');let messages;
  const session=createSession({root,trusted:true,budgetUsd:1,projectRules:['AGENTS.md'],buffers:()=>({'AGENTS.md':{text:'Current rules',version:2}}),
    provider:{ceiling:()=>0,complete:async(m)=>{messages=m;return {costUsd:0,text:'plan',toolCalls:[]};}}});
  const result=await session.run('Plan');const context=JSON.parse(messages[1].content);assert.equal(context.projectRules[0].text,'Current rules');
  assert.notEqual(result.summary.projectRules[0].textSha256,result.summary.projectRules[0].sha256);assert.equal(result.summary.projectRules[0].dirty,true);
  await session.invoke('read_file',{path:'AGENTS.md'},'read');
  await assert.rejects(session.invoke('propose_patch',{summary:'change',changes:[{operation:'write',path:'AGENTS.md',content:'new',to:null}]},'patch'),/read-only/);
});
test('oversized, duplicate and excluded rules are rejected before a provider call',async t=>{
  const root=await directory(t);await fs.writeFile(path.join(root,'rules.md'),'x'.repeat(8193));const workspace=new Workspace(root);
  await assert.rejects(readRules(workspace,['rules.md']),/8 KiB/);await assert.rejects(readRules(workspace,['rules.md','rules.md']),/distinct/);await assert.rejects(readRules(workspace,['.env']),/Excluded/);
});
test('read-only planning cannot trigger the Auto baseline even with checks configured',async t=>{
  const root=await directory(t);let checked=0;
  const session=createSession({root,trusted:true,budgetUsd:1,readOnly:true,mode:'auto',allowChecks:true,checkLanguage:'python',onCheck:async()=>checked++,provider:{ceiling:()=>0,complete:async()=>({costUsd:0,text:'plan',toolCalls:[]})}});
  await session.run('Plan');assert.equal(checked,0);
});

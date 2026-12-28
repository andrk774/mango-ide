'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {OpenAIProvider,createSession}=require('../index.cjs');
const {AnthropicProvider}=require('../anthropic-provider.cjs');
test('Anthropic maps tool conversations, native authentication and usage without retries',async()=>{
  let request,calls=0;
  const provider=new AnthropicProvider({apiKey:'synthetic-claude-key',model:'configured-model',inputUsdPerMillion:1,outputUsdPerMillion:2,fetch:async(url,options)=>{
    calls++;request={url,options,body:JSON.parse(options.body)};
    return new Response(JSON.stringify({id:'msg1',model:'configured-model',stop_reason:'tool_use',content:[{type:'text',text:'Review'},{type:'tool_use',id:'t2',name:'read_file',input:{path:'app.js'}}],usage:{input_tokens:10,output_tokens:5}}));
  }});
  const result=await provider.complete([{role:'system',content:'policy'},{role:'user',content:'inspect'},{role:'assistant',content:null,tool_calls:[{id:'t1',function:{name:'list_files',arguments:'{}'}}]},{role:'tool',tool_call_id:'t1',content:'["app.js"]'}],[{function:{name:'read_file',description:'Read',parameters:{type:'object'}}}]);
  assert.equal(request.url,'https://api.anthropic.com/v1/messages');assert.equal(request.options.headers['x-api-key'],'synthetic-claude-key');assert.equal(request.options.redirect,'error');assert.equal(request.body.messages[2].content[0].tool_use_id,'t1');assert.equal(result.toolCalls[0].function.name,'read_file');assert.equal(result.costUsd,.00002);assert.equal(calls,1);
});
test('Anthropic truncated response does not claim completion or known cost',async()=>{
  const p=new AnthropicProvider({apiKey:'test-key',model:'m',inputUsdPerMillion:1,outputUsdPerMillion:1,fetch:async()=>new Response(JSON.stringify({content:[],stop_reason:'max_tokens',usage:{input_tokens:1,output_tokens:1}}))});await assert.rejects(p.complete([],[]),/incomplete/);
});
test('local OpenAI-compatible requests never send cloud credentials and do not require usage',async()=>{
  let options;const p=new OpenAIProvider({local:true,apiKey:'must-not-leave',model:'local',endpoint:'http://127.0.0.1:11434/v1',fetch:async(_u,o)=>{options=o;return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');}});
  const result=await p.complete([{role:'user',content:'test'}],[]);assert.equal(result.costUsd,0);assert(!options.headers.Authorization);assert(!JSON.stringify(options).includes('must-not-leave'));
  assert.throws(()=>new OpenAIProvider({local:true,endpoint:'https://example.org'}));
});
test('stream timings start at first nonempty text instead of role or usage frames',async()=>{
  const encoder=new TextEncoder();let release;
  const gate=new Promise(resolve=>{release=resolve;});
  let gotText=false;
  const provider=new OpenAIProvider({local:true,model:'local',endpoint:'http://127.0.0.1:11434/v1',fetch:async()=>new Response(new ReadableStream({async start(controller){
    controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n'));
    await gate;
    controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
    controller.close();
  }}))});
  const pending=provider.complete([],[],{onText:()=>{gotText=true;}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(gotText,false);release();
  const result=await pending;
  assert.equal(result.text,'ok');assert.equal(gotText,true);
  assert.equal(result.performance.source,'first-streamed-text');
  assert(Number.isFinite(result.performance.ttftMs));assert(result.performance.ttftMs>=0);
  const empty=new OpenAIProvider({local:true,model:'local',endpoint:'http://127.0.0.1:11434/v1',fetch:async()=>new Response('data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')});
  assert.equal((await empty.complete([],[])).performance.ttftMs,null);
});
test('per-task budget blocks the next paid call without resetting shared project accounting',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-task-budget-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let calls=0;
  const session=createSession({root,budgetUsd:10,taskBudgetUsd:.15,trusted:true,provider:{ceiling:()=>.1,complete:async()=>{calls++;return {costUsd:.1,text:'',toolCalls:[{id:'read',function:{name:'list_files',arguments:'{}'}}]};}}});
  await assert.rejects(session.run('inspect'),/task budget/);assert.equal(calls,1);assert.equal(session.budget.spent,.1);assert.equal(session.budget.pending,null);
});
test('read-only tasks enforce the tool boundary independently of model output',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-readonly-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const session=createSession({root,budgetUsd:1,trusted:true,readOnly:true});await assert.rejects(session.invoke('propose_patch',{},'x'),/Read-only/);
});

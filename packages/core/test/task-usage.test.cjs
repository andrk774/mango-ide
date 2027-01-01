'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const {createSession}=require('../index.cjs');

async function fixture(t,answers){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-task-usage-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const provider={model:'fixture',ceiling:()=>.2,complete:async()=>{
   const next=answers.shift();
   if(next instanceof Error)throw next;
   assert.ok(next,'unexpected model call');
   return next;
 }};
 return createSession({root,provider,budgetUsd:5,trusted:true});
}
function step(input,output,costUsd,done=false){
 return {text:done?'ok':'',costUsd,usage:{prompt_tokens:input,completion_tokens:output,total_tokens:input+output},
   toolCalls:done?[]:[{id:'list',function:{name:'list_files',arguments:'{}'}}]};
}

test('task totals start fresh, distinguish the last step and omit unrelated fields',async t=>{
 const a=step(80,10,.125);
 a.usage.parts=[{model:'injected',costUsd:123}];
 a.usage.prompt_tokens_details={cached_tokens:50};
 a.usage.cache_cost_basis='input-ceiling';
 const session=await fixture(t,[step(4,1,.125,true),a,step(12,8,.0625),step(7,3,0,true)]);
 await session.run('prior');
 let emitted;
 const result=await session.run('current',[],event=>{if(event.type==='outcome')emitted=event.data;});
 assert.equal(result.usage.total_tokens,120);
 assert.equal(result.usage.prompt_tokens,99);
 assert.equal(result.usage.completion_tokens,21);
 assert.equal(result.usage.cache_cost_basis,'input-ceiling');
 assert.equal(result.usage.cache_read_input_tokens,50);
 assert.equal(result.lastStepUsage.total_tokens,10);
 assert.equal(result.taskCostUsd,.1875);
 assert.equal(result.budget.spent,.3125);
 assert.equal(result.budget.events.some(e=>e.parts),false);
 assert.deepEqual(emitted.usage,result.usage);
 assert.equal(result.steps,3);
});

test('failure preserves known figures without claiming a full charge or a zero-token reply',async t=>{
 const session=await fixture(t,[step(80,10,.125),new Error('interrupted')]);
 await assert.rejects(session.run('partial'),e=>{
   const r=e.outcome;
   assert.equal(r.steps,2);
   assert.equal(r.taskCostUsd,null);
   assert.equal(r.knownCostUsd,.125);
   assert.equal(r.usage.knownTokens,90);
   assert.equal(r.usage.total_tokens,null);
   assert.equal(r.lastStepUsage,null);
   assert.equal(r.budget.unknown,true);
   return true;
 });
});

test('valid usage survives unknown price and does not release the reservation',async t=>{
 const session=await fixture(t,[step(12,8,null,true)]);
 const r=await session.run('unpriced');
 assert.equal(r.taskCostUsd,null);
 assert.equal(r.usage.total_tokens,20);
 assert.equal(r.budget.reserved,.2);
 assert.equal(r.budget.unknown,true);
});

test('cancelling after receipt includes the settled response',async t=>{
 const session=await fixture(t,[step(4,7,.125,true)]);
 await assert.rejects(session.run('cancel',[],e=>{
  if(e.type==='budget'&&e.data.spent>0)session.cancel();
 }),e=>{
   assert.equal(e.outcome.status,'stopped');
   assert.equal(e.outcome.taskCostUsd,.125);
   assert.equal(e.outcome.usage.total_tokens,11);
   return true;
 });
});

test('fourth call limit includes every completed call even with missing usage',async t=>{
 const unknown=step(1,2,0);
 delete unknown.usage;
 const session=await fixture(t,[unknown,step(1,2,0),step(1,2,0),step(1,2,0)]);
 const r=await session.run('limit');
 assert.equal(r.reason,'call_limit');
 assert.equal(r.usage.knownTokens,9);
 assert.equal(r.usage.total_tokens,null);
 assert.equal(r.taskCostUsd,0);
 assert.equal(r.lastStepUsage.total_tokens,3);
});

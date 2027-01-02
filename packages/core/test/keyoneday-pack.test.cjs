'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createSession,OpenAIProvider,Ledger}=require('../index.cjs');
const {AnthropicProvider}=require('../anthropic-provider.cjs');
const {ResponsesProvider}=require('../responses-provider.cjs');

const billingMode='keyoneday-pack';
const config={billingMode,providerKind:'anthropic',local:false,endpoint:'https://api.keyoneday.ru/v1',
 apiKey:'fixture-secret-pack',model:'fixture-model',trusted:true,budgetUsd:1};
const usage={input_tokens:10,output_tokens:4,cache_read_input_tokens:30,cache_creation_input_tokens:7,
 cache_creation:{ephemeral_5m_input_tokens:5,ephemeral_1h_input_tokens:2}};
function reply(stats,tool=false){
 const content=tool?[{type:'tool_use',id:'tool1',name:'list_files',input:{}}]:[{type:'text',text:'ok'}];
 return new Response(JSON.stringify({stop_reason:tool?'tool_use':'end_turn',content,usage:stats}));
}
async function workspace(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-pack-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return {root,historyDirectory:path.join(root,'history'),sessionId:'shared'};
}

test('prepaid mode requires the exact KeyOneDay Anthropic route and retains the normal context checks',async()=>{
 for(const item of [{providerKind:'openai'},{providerKind:'responses'},{providerKind:undefined},{local:true},
   {endpoint:'https://api.keyoneday.ru.example/v1'},{endpoint:'https://api.keyoneday.ru/v1/'},
   {endpoint:'https://api.anthropic.com/v1'},{endpoint:undefined}]){
  assert.throws(()=>new AnthropicProvider({...config,...item}),/KeyOneDay/);
 }
 for(const Provider of [OpenAIProvider,ResponsesProvider])assert.throws(()=>new Provider(config),/KeyOneDay/);
 let calls=0;
 const p=new AnthropicProvider({...config,fetch:async()=>{calls++;return reply(usage);}});
 assert.equal(p.ceiling([],[]),0);
 assert.throws(()=>p.ceiling([{role:'user',content:config.apiKey}],[]),/credential/);
 assert.throws(()=>p.ceiling([{role:'user',content:'a'.repeat(300001)}],[]),/context/);
 assert.throws(()=>new AnthropicProvider({...config,apiKey:''}).ceiling([],[]),/configured/);
 assert.throws(()=>new AnthropicProvider({...config,maxOutputTokens:0}),/token cap/);
 assert.equal(calls,0);
});

test('prepaid usage counts cache once, carries no price and records a two-step task',async t=>{
 const ctx=await workspace(t);
 let calls=0;
 const client=new AnthropicProvider({...config,fetch:async()=>reply(usage)});
 const a=await client.complete([],[]);
 assert.equal(a.costUsd,null);assert.equal(a.billingMode,billingMode);
 assert.equal(a.usage.total_tokens,51);
 assert.deepEqual(a.usage.cache_creation,usage.cache_creation);
 const session=createSession({...config,...ctx,fetch:async(url,o)=>{
   assert.equal(url,config.endpoint+'/messages');assert.equal(o.redirect,'error');
   return reply(usage,++calls===1);
 }});
 const r=await session.run('fixture');
 assert.equal(calls,2);assert.equal(r.billingMode,billingMode);
 assert.equal(r.taskCostUsd,null);assert.equal(r.knownCostUsd,null);
 assert.equal(r.usage.prompt_tokens,94);assert.equal(r.usage.total_tokens,102);
 assert.equal(r.usage.completion_tokens,8);assert.equal(r.usage.cache_read_input_tokens,60);
 assert.equal(r.usage.cache_creation_input_tokens,14);
 assert.equal(r.lastStepUsage.total_tokens,51);
 assert.deepEqual(r.usage.cache_creation,{ephemeral_5m_input_tokens:10,ephemeral_1h_input_tokens:4});
 const state=r.budget;
 assert.equal(state.unknown,false);assert.equal(state.spent,0);
 assert.equal(state.pending,null);assert.equal(state.reserved,0);
 assert.equal(state.events.length,4);
 assert(state.events.every(e=>e.billingMode===billingMode));
 assert(state.events.filter(e=>e.type==='model.settled').every(e=>e.costUsd===null&&e.tokens===51));
 assert.doesNotMatch(JSON.stringify(state),/fixture-secret-pack/);
});

test('failed or missing pack usage never invents a charge or blocks subsequent USD requests',async t=>{
 const ctx=await workspace(t);
 const failed=createSession({...config,...ctx,fetch:async()=>new Response('',{status:403})});
 await assert.rejects(failed.run('error'),e=>{
  assert.equal(e.outcome.billingMode,billingMode);assert.equal(e.outcome.usage.total_tokens,null);
  assert.equal(e.outcome.taskCostUsd,null);assert.equal(e.outcome.budget.unknown,false);
  return /HTTP 403/.test(e.message);
 });
 const noUsage=createSession({...config,...ctx,fetch:async()=>reply(undefined)});
 const partial=await noUsage.run('no counters');
 assert.equal(partial.usage.total_tokens,null);assert.equal(partial.budget.events.at(-1).tokens,undefined);
 const paid=createSession({...config,...ctx,billingMode:undefined,inputUsdPerMillion:2,outputUsdPerMillion:4,
    fetch:async()=>reply({input_tokens:10,output_tokens:3})});
 const r=await paid.run('paid');
 assert.equal(r.taskCostUsd,.000032);assert.equal(r.budget.spent,.000032);
 assert.equal(r.billingMode,undefined);
});

test('a USD call to the same host still needs rates and a confirmed charge',async t=>{
 const ctx=await workspace(t);
 const paid={...config,...ctx,billingMode:undefined,fetch:async()=>reply(usage)};
 assert.throws(()=>new AnthropicProvider(paid).ceiling([],[]),/price/);
 const session=createSession({...paid,inputUsdPerMillion:1,outputUsdPerMillion:3});
 const r=await session.run('unknown cache price');
 assert.equal(r.taskCostUsd,null);assert.equal(r.budget.unknown,true);
 assert(r.budget.reserved>0);
 const book=new Ledger(1,{directory:ctx.historyDirectory,sessionId:ctx.sessionId});
 await assert.rejects(book.reserve(0,'pack',{billingMode,provider:'KeyOneDay'}),/unknown|interrupted/);
});

test('pack-only and mixed comparisons keep pack tokens out of USD settlement',async()=>{
 const ledger=new Ledger(1);
 const token={billingMode,provider:'KeyOneDay',profile:'prepaid',model:'fixture',costUsd:null,tokens:42};
 const paid={provider:'OpenAI',profile:'paid',model:'other',costUsd:.12,tokens:10};
 await assert.rejects(ledger.reserve(.10,'wrong',token),/reservation/);
 await assert.rejects(ledger.reserve(0,'wrong-provider',{...token,provider:'OpenAI'}),/reservation/);
 await ledger.reserve(0,'pack',token);
 await ledger.settle(0,'pack',{parts:[token,{...token,tokens:undefined}]});
 assert.equal(ledger.snapshot().unknown,false);
 assert.equal(ledger.snapshot().events.at(-1).costUsd,null);
 await ledger.reserve(.4,'mixed');
 await ledger.settle(.12,'mixed',{parts:[token,paid]});
 const state=ledger.snapshot();
 assert.equal(state.unknown,false);assert.equal(state.spent,.12);
 assert.deepEqual(state.events.at(-1).parts,[token,paid]);
 await ledger.reserve(.4,'mixed-incomplete');
 await ledger.settle(0,'mixed-incomplete',{parts:[token,{...paid,costUsd:null}]});
 assert.equal(ledger.snapshot().unknown,true);
 assert.equal(ledger.snapshot().reserved,.4);
});

test('pack-only usage cannot be claimed against an ordinary USD reservation',async()=>{
 const ledger=new Ledger(1);
 await ledger.reserve(.25,'usd');
 await ledger.settle(0,'usd',{parts:[{billingMode,provider:'KeyOneDay',costUsd:null,tokens:1}]});
 assert.equal(ledger.snapshot().unknown,true);
 assert.equal(ledger.snapshot().reserved,.25);
});

test('a truncated pack result remains incomplete but retains reported token debits',async t=>{
 const ctx=await workspace(t);
 const truncated=createSession({...config,...ctx,fetch:async()=>new Response(JSON.stringify({
   content:[{type:'text',text:'partial'}],stop_reason:'max_tokens',usage
 }))});
 await assert.rejects(truncated.run('fixture'),e=>{
  assert.match(e.message,/incomplete/);assert.equal(e.outcome.status,'error');
  assert.equal(e.outcome.usage.total_tokens,51);
  assert.equal(e.outcome.usage.cache_read_input_tokens,30);
  assert.deepEqual(e.outcome.usage.cache_creation,usage.cache_creation);
  assert.equal(e.outcome.budget.events.at(-1).tokens,51);
  assert.equal(e.outcome.budget.unknown,false);
  return true;
 });
});

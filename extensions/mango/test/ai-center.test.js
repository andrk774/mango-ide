'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {Profiles}=require('../ai-profiles'),{SecretStore}=require('../secret-store');
const {available}=require('../model-probe');
const {batch,totals}=require('../ai-requests');
const {render}=require('../ai-center');
const {Ledger}=require('../../../packages/core/ledger.cjs');
const {connect}=require('../mcp-client');
const open={providerKind:'responses',endpoint:'https://api.openai.com/v1',model:'model-1',taskBudget:0.1,inputPrice:1,outputPrice:3};
const claude={...open,providerKind:'anthropic',endpoint:'https://api.anthropic.com/v1',model:'model-2'};
const local={...open,providerKind:'openai',localModel:true,endpoint:'http://127.0.0.1:11434/v1'};
function fixture(){
  const db=new Map(),values=new Map(),globalState={get:k=>structuredClone(values.get(k)),update:async(k,v)=>values.set(k,structuredClone(v))};
  const vault=new SecretStore({store:async(k,v)=>db.set(k,v),get:async k=>db.get(k),delete:async k=>db.delete(k)},'darwin');
  const a={context:{globalState},vault,publish(){}};
  const profiles=new Profiles({window:{showInputBox:async()=>undefined}},a);
  return {profiles,a,db,values};
}
test('profiles switch, restart and forget independently without keys in settings or HTML',async()=>{
  const {profiles:p,a,db,values}=fixture();
  const first=await p.add(open,'fixture-alpha',true),second=await p.add(claude,'fixture-beta',true);
  await p.add(local,'ignored',true);assert.equal(a.key,'');assert.equal(db.size,2);
  await p.select(first);assert.equal(a.key,'fixture-alpha');
  assert.equal(await new Profiles(p.v,a).restore(),'fixture-alpha');
  await p.select(second);assert.equal(a.key,'fixture-beta');
  await p.write({...p.data,routes:{plan:first.id},codex:{id:first.id,model:'review'}});
  assert.equal((await p.route('plan','root')).key,'fixture-alpha');
  assert.equal((await p.route('explain','root')).key,'fixture-beta');
  await p.forget(first.id,true);assert.equal(db.size,1);assert.equal(p.data.codex,undefined);
  assert.equal((await p.route('plan','root')).key,'fixture-beta');
  const html=render(p.list,p.active,p.data,new Ledger(1).snapshot());
  assert.doesNotMatch(html+JSON.stringify([...values.values()]),/fixture-(alpha|beta)/);
  assert.match(html,/Claude/);
  await p.forget(second.id);assert.equal(db.size,0);assert.equal(a.key,'');
  await assert.rejects(p.select(second),/ключ/);
});
test('storage failures leave prior choices intact, busy tasks cannot race setup',async()=>{
  const {profiles:p,a,db}=fixture();const original=await p.add(open,'alpha',true);
  a.running=true;await assert.rejects(p.edit(()=>p.select(original)),/завершите/);a.running=false;
  a.context.globalState.update=async()=>{throw Error('offline');};
  await assert.rejects(p.edit(()=>p.add(claude,'beta',true)),/offline/);
  assert.equal(p.current.id,original.id);assert.equal(a.key,'alpha');assert.equal(db.size,1);assert.equal(p.busy,false);
});
test('fallback preflight switches only on availability errors, never replays generation',async()=>{
  const probe=status=>available(open,'fixture',{fetch:async(url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/models');assert.equal(opts.method,'GET');
    return new Response('{}',{status});
  }});
  assert.equal(await probe(503),false);assert.equal(await probe(404),true);assert.equal(await probe(429),false);
  await assert.rejects(probe(401),/доступ/);
  await assert.rejects(probe(403),/доступ/);
  assert.equal(await available(open,'fixture',{fetch:async()=>{throw Error('offline');}}),false);
});
test('comparison reserves the whole amount before any call, aggregates per profile and keeps requests private',async()=>{
  const budget=new Ledger(1),signal=new AbortController().signal;
  let started=0;
  const jobs=[open,claude].map((p,i)=>({p:{...p,id:'p'+i},client:{ceiling:()=>0.08,complete:async()=>{
    started++;await new Promise(resolve=>setImmediate(resolve));
    assert.equal(started,2);return {text:'fixture-response',toolCalls:[],usage:{total_tokens:4},costUsd:0.01};
  }}}));
  await assert.rejects(batch(jobs,[],new Ledger(0.12),signal),/Insufficient/);assert.equal(started,0);
  const results=await batch(jobs,[],budget,signal);assert(results.every(r=>r.ok));
  const state=budget.snapshot();assert.equal(state.spent,0.02);assert.doesNotMatch(JSON.stringify(state),/fixture-response/);
  assert.deepEqual(totals(state).map(r=>[r.provider,r.tokens,r.usd]),[['responses',4,0.01],['anthropic',4,0.01]]);
});
test('unknown charge blocks later attempts, local error has zero spend, aborted work is not started',async()=>{
  let calls=0;
  const job={p:open,client:{ceiling:()=>0.01,complete:async()=>{calls++;throw Error('interrupted');}}};
  const book=new Ledger(1),signal=new AbortController().signal;
  await assert.rejects(batch([job],[],book,AbortSignal.abort()));assert.equal(calls,0);
  await batch([job],[],book,signal);
  assert.equal(book.snapshot().unknown,true);assert.equal(totals(book.snapshot())[0].unknown,1);
  await assert.rejects(batch([job],[],book,signal));assert.equal(calls,1);
  const free=new Ledger(1);await batch([{...job,p:local}],[],free,signal);assert.equal(free.snapshot().unknown,false);
});

test('optional model check reports whole-request rate, leaving TTFT and cold start unknown',async()=>{
 const old=Date.now;let calls=0;
 Date.now=()=>1000+1000*calls++;
 try {
  const results=await batch([{p:local,client:{ceiling:()=>0,complete:async()=>({text:'fixture',toolCalls:[],usage:{completion_tokens:10,total_tokens:15},costUsd:0})}}],[],new Ledger(1),new AbortController().signal);
  assert.equal(results[0].performance.outputTokens,10);
  assert.equal(results[0].performance.ttftMs,null);
  assert.equal(results[0].performance.coldStart,'unknown');
  assert.equal(results[0].performance.endToEndTokensPerSecond,10/(results[0].ms/1000));
 }finally{Date.now=old;}
});
test('model diagnostics retain streamed timing and render only matching endpoint/model safely',async()=>{
  const results=await batch([{p:local,client:{ceiling:()=>0,complete:async()=>({text:'ok',toolCalls:[],costUsd:0,performance:{ttftMs:12}})}}],[],new Ledger(1),new AbortController().signal);
  assert.equal(results[0].performance.ttftMs,12);
  const html=render([{...local,id:'local-fixture'}],undefined,{routes:{}},new Ledger(1).snapshot(),[
    {endpoint:local.endpoint,model:local.model,summary:'TTFT 12 ms <script>unsafe</script>'},
    {endpoint:'http://127.0.0.1:9999/v1',model:local.model,summary:'unrelated measurement'}
  ]);
  assert.match(html,/TTFT 12 ms/);assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>|unrelated measurement/);
});
test('stdio MCP negotiates protocol and lists tools before one approved call',async()=>{
  const mock="const r=require('node:readline').createInterface({input:process.stdin});r.on('line',l=>{const m=JSON.parse(l);if(!m.id)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'demo'}]}:{content:[{type:'text',text:m.params.arguments.value}]};console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}))})";
  const client=await connect(process.execPath,['-e',mock]);
  try{
    assert.deepEqual(client.tools,[{name:'demo'}]);await assert.rejects(client.call('other',{}));
    assert.equal(await client.call('demo',{value:'готово'}),'готово');
  }finally{client.close();}
});
test('MCP rejects invalid lines and ends an unresponsive process',async()=>{
  await assert.rejects(connect(process.execPath,['-e','console.log("bad")']),/JSON-RPC/);
  await assert.rejects(connect(process.execPath,['-e','setInterval(()=>{},500)'],{timeout:150}),/ожидания/);
});

test('legacy settings require confirmation before moving one verified key, ignoring project overrides',async()=>{
 const {profiles:p,db}=fixture();
 await p.a.vault.save('fixture-old');
 p.v.workspace={getConfiguration:()=>({inspect:k=>({globalValue:open[k],workspaceValue:claude[k]})})};
 p.v.window.showWarningMessage=async()=>undefined;
 await p.importLegacy();
 assert.equal(p.list.length,0);assert.equal(db.size,1);
 p.v.window.showWarningMessage=async()=> 'Перенести';
 const one=await p.edit(()=>p.importLegacy());
 assert.equal(one.endpoint,open.endpoint);
 assert.equal(await p.key(one),'fixture-old');
 assert.equal(await p.a.vault.load(),null);
 assert.equal(db.size,1);
});

test('inline rejects an echoed function while preserving a missing expression',()=>{
 const {completionText}=require('../inline');
 const before='function add(a, b) {\n  return ';
 assert.equal(completionText('function add(a, b) { return a + b; }','',before),'');
 assert.equal(completionText('a + b',';',before),'a + b');
});

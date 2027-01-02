'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Ledger}=require('../../../packages/core/ledger.cjs');
const {make,batch,totals,report}=require('../ai-requests');
const {render}=require('../ai-center');

const billingMode='keyoneday-pack';
const pack={id:'pack-a',billingMode,model:'claude-sonnet-5',localModel:false,
 providerKind:'anthropic',endpoint:'https://api.keyoneday.ru/v1'};
const other={...pack,id:'pack-b',model:'claude-opus-5'};
const paid={id:'paid-c',providerKind:'responses',model:'fixture-paid',taskBudget:.25,endpoint:'https://example.org/v1'};
const usage={input_tokens:5,output_tokens:4,cache_read_input_tokens:20,cache_creation_input_tokens:3};
const messages=[{role:'user',content:'private prompt'}];
const run=(book,...jobs)=>batch(jobs,messages,book,new AbortController().signal);
const answer=(reason='end_turn')=>Response.json({content:[{type:'text',text:'private answer'}],usage,stop_reason:reason});
const html=(state,...profiles)=>render(profiles,pack.id,{routes:{}},state);
const summary=state=>totals(state).map(r=>[r.profile,r.requests,r.tokens,r.missing,r.usd,r.unknown]);
function profileJob(p=pack,fetch=async()=>answer()){
 const client=make(p,'private-fixture-key',128);
 // Replace transport on this instance only. No network or shared global mocks.
 client.fetch=fetch;
 return {p,client};
}
function priced(costUsd){
 return {p:paid,client:{ceiling:()=>.25,complete:async()=>({text:'ok',toolCalls:[],costUsd,usage:{total_tokens:10}})}};
}
async function openLedger(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mango-center-pack-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 return ()=>new Ledger(1,{directory,sessionId:'accounting'});
}

test('KeyOneDay single and multi-model batches retain pack-only counters across restart',async t=>{
 const open=await openLedger(t),book=open();
 const [single]=await run(book,profileJob());
 assert.equal(single.tokens,32);
 assert.equal(single.costUsd,null);
 assert.equal(single.billingMode,billingMode);
 const rows=await run(book,profileJob(),profileJob(other,async()=>new Response('',{status:403})));
 assert.equal(rows[0].ok,true);
 assert.equal(rows[1].ok,false);
 assert.match(rows[1].text,/403/);
 assert.match(report(rows),/Токены · 32.*Пакет токенов/);
 assert.match(report(rows),/нет данных.*Пакет токенов/);
 assert.doesNotMatch(report(rows),/\$|нужна сверка/);
 const reopened=open();await reopened.initialize();
 const state=reopened.snapshot();
 assert.equal(state.spent,0);
 assert.equal(state.reserved,0);
 assert.equal(state.unknown,false);
 assert.equal(state.pending,null);
 assert.deepEqual(summary(state),[['pack-a',2,64,0,null,0],['pack-b',1,0,1,null,0]]);
 assert.doesNotMatch(JSON.stringify(state),/private/);
 const view=html(state,pack,other);
 assert.match(view,/64<progress/);
 assert.match(view,/Пакет токенов/);
 assert.doesNotMatch(view,/\$|нужна сверка|Сверить списание|Тарифы кэша/);
});

test('mixed comparisons reserve and settle the paid part only',async()=>{
 const book=new Ledger(.25);
 const replies=await run(book,profileJob(),priced(.125));
 const state=book.snapshot();
 assert.equal(state.events[0].ceilingUsd,.25);
 assert.equal(state.spent,.125);
 assert.equal(state.unknown,false);
 assert.deepEqual(summary(state),[['pack-a',1,32,0,null,0],['paid-c',1,10,0,.125,0]]);
 assert.match(report(replies),/Пакет токенов[\s\S]*Расход · \$0\.125000/);
 const view=html(state,pack,paid);
 assert.match(view,/pack-a.*32<progress.*<td>Пакет токенов<\/td>.*paid-c.*\$0\.125000<progress/);
 assert.doesNotMatch(view,/нужна сверка|Сверить списание/);
 await assert.rejects(run(book,profileJob(),priced(.125)),/Insufficient/);
});

test('reconciliation of a mixed batch never allocates its receipt to a prepaid model',async t=>{
 const book=(await openLedger(t))();
 await run(book,profileJob(),priced(null));
 assert.equal(book.snapshot().unknown,true);
 assert.equal(book.snapshot().reserved,.25);
 assert.deepEqual(summary(book.snapshot()),[['pack-a',1,32,0,null,0],['paid-c',1,10,0,0,1]]);
 const receipt=await book.reconciliation();
 const state=await book.reconcile({...receipt,confirmed:true,amountUsd:.0625,note:'fixture receipt'});
 assert.equal(state.spent,.0625);
 assert.deepEqual(summary(state),[['pack-a',1,32,0,null,0],['paid-c',1,10,0,.0625,0]]);
 assert.doesNotMatch(html(state,pack,paid),/нужна сверка|Сверить списание|без разбивки/);
});

test('prepaid batches reject mismatched billing before reserving or calling the model',async()=>{
 const book=new Ledger(1);
 const job=profileJob();
 job.client.ceiling=()=>.1;
 await assert.rejects(run(book,job),/KeyOneDay/);
 assert.equal(book.snapshot().events.length,0);
});

test('truncated pack responses keep known usage without claiming success or a dollar amount',async()=>{
 const book=new Ledger(1);
 const [row]=await run(book,profileJob(pack,async()=>answer('max_tokens')));
 assert.equal(row.ok,false);
 assert.equal(row.tokens,32);
 assert.match(report([row]),/Токены · 32.*Пакет токенов/);
 assert.deepEqual(summary(book.snapshot()),[['pack-a',1,32,0,null,0]]);
});

test('a pack failure without an error object still closes the ledger',async()=>{
 const book=new Ledger(1),job=profileJob();
 job.client.complete=async()=>{throw undefined;};
 const [row]=await run(book,job);
 assert.equal(row.ok,false);
 assert.equal(book.snapshot().pending,null);
 assert.equal(book.snapshot().unknown,false);
 assert.deepEqual(summary(book.snapshot()),[['pack-a',1,0,1,null,0]]);
});

test('the same route and model can have separate prepaid and USD histories',async()=>{
 const book=new Ledger(1);
 await run(book,profileJob());
 const p={...pack,inputPrice:1,outputPrice:2,taskBudget:.25};
 delete p.billingMode;
 const job=profileJob(p,async()=>Response.json({
   content:[{type:'text',text:'ok'}],stop_reason:'end_turn',usage:{input_tokens:5,output_tokens:4}
 }));
 const [answer]=await run(book,job);
 assert.equal(answer.costUsd,13/1e6);
 assert.deepEqual(summary(book.snapshot()),[['pack-a',1,32,0,null,0],['pack-a',1,9,0,13/1e6,0]]);
 assert.match(report([answer]),/Расход · \$0\.000013/);
});

'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Ledger}=require('../../../packages/core/ledger.cjs');
const {batch,totals,report}=require('../ai-requests');
const {render}=require('../ai-center');

async function ledger(t){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mango-comparison-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  return ()=>new Ledger(1,{directory,sessionId:'comparison'});
}
const job=(id,complete)=>({
  p:{providerKind:'responses',model:'model-'+id,id,taskBudget:.25},
  client:{ceiling:()=>.25,complete}
});
const answer=(costUsd,tokens)=>async()=>({
  text:'private completion',toolCalls:[],usage:{total_tokens:tokens},costUsd
});
const rows=state=>totals(state).map(r=>[r.profile,r.requests,r.tokens,r.missing,r.usd,r.unknown]);
const html=state=>render([],null,{routes:{}},state);

test('partial comparison keeps known usage across restart, then reconciles the whole batch once',async t=>{
  const open=await ledger(t),book=open();
  await batch([job('a',answer(.125,18)),job('b',async()=>{throw Error('private HTTP 503');})],
    [{role:'user',content:'private prompt'}],book,new AbortController().signal);
  const reopened=open();await reopened.initialize();
  const pending=reopened.snapshot();
  assert.equal(pending.unknown,true);
  assert.equal(pending.reserved,.5);
  assert.equal(pending.spent,0);
  assert.equal(pending.pending,pending.events[0].requestId);
  assert.doesNotMatch(JSON.stringify(pending),/private/);
  assert.deepEqual(rows(pending),[['a',1,18,0,.125,0],['b',1,0,1,0,1]]);
  assert.match(html(pending),/model-a.*18<progress.*\$0\.125000<progress.*model-b.*нужна сверка/);
  await assert.rejects(reopened.reserve(.1,'blocked'),/unknown cost/);
  const receipt=await reopened.reconciliation();
  assert.equal(receipt.partCount,2);
  assert.equal(receipt.knownUsd,.125);
  const confirm={...receipt,amountUsd:.1875,confirmed:true,note:'provider receipts'};
  const final=await reopened.reconcile(confirm);
  assert.equal(final.unknown,false);
  assert.equal(final.spent,.1875);
  assert.equal(final.reserved,0);
  assert.equal(final.pending,null);
  assert.deepEqual(rows(final),[['a',1,18,0,.125,0],['b',1,0,1,.0625,0]]);
  assert.doesNotMatch(html(final),/Группа моделей|нужна сверка/);
  await assert.rejects(reopened.reconcile(confirm));
  const again=open();await again.initialize();
  assert.deepEqual(rows(again.snapshot()),rows(final));
  await assert.rejects(again.reserve(.82,'too-much'),/Insufficient/);
});

test('cancelled comparisons keep successful and unpriced tokens without inventing an allocation',async t=>{
  const book=(await ledger(t))(),controller=new AbortController();
  const jobs=[job('a',answer(.125,18)),job('b',answer(null,1112)),job('c',(_,tools,{signal})=>
    new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      setImmediate(()=>controller.abort());
    }))];
  const results=await batch(jobs,[],book,controller.signal);
  assert.equal(results[2].text,'Остановлено');
  assert.deepEqual(rows(book.snapshot()),[['a',1,18,0,.125,0],['b',1,1112,0,0,1],['c',1,0,1,0,1]]);
  const state=await book.reconcile({...await book.reconciliation(),confirmed:true,amountUsd:.25,note:'aggregate bill'});
  assert.deepEqual(rows(state),[['a',1,18,0,.125,0],['b',1,1112,0,0,0],['c',1,0,1,0,0],[undefined,0,0,0,.125,0]]);
  assert.match(html(state),/без разбивки/);
  assert.doesNotMatch(html(state),/нужна сверка/);
});

test('a confirmed total below estimates never produces a negative or extra charge',async t=>{
  const book=(await ledger(t))();
  await batch([job('a',answer(.125,18)),job('b',answer(null,8))],[],book,new AbortController().signal);
  const state=await book.reconcile({...await book.reconciliation(),confirmed:true,amountUsd:.0625,note:'discounted bill'});
  assert.deepEqual(rows(state),[['a',1,18,0,0,0],['b',1,8,0,0,0],[undefined,0,0,0,.0625,0]]);
  assert.equal(state.events.find(e=>e.type==='model.cost_unknown').parts[0].costUsd,.125);
  assert.equal(state.spent,.0625);
});

test('a confirmed zero clears tiny estimates and floating-point roundoff never creates a charge',()=>{
  function reconcile(costs,costUsd){
    const parts=costs.map((amount,i)=>({profile:String(i),costUsd:amount}));
    return totals({events:[
      {type:'model.reserved',requestId:'batch'},
      {type:'model.cost_unknown',requestId:'batch',parts},
      {type:'model.reconciled',requestId:'batch',costUsd}
    ]}).map(row=>row.usd);
  }
  assert.deepEqual(reconcile([1e-10,null],0),[0,0]);
  assert.deepEqual(reconcile([.1,.2,null],.3),[.1,.2,0]);
  assert.deepEqual(reconcile([.3,null,null],.1+.2),[.3,0,0]);
});

test('reject invalid costs per profile and omit unsafe token counts from reports and saved usage',async()=>{
  const book=new Ledger(1);
  const results=await batch([job('a',answer(.3,2)),job('b',answer(.125,-10)),job('c',answer(null,'private'))],[],book,new AbortController().signal);
  assert.deepEqual(rows(book.snapshot()),[['a',1,2,0,0,1],['b',1,0,1,.125,0],['c',1,0,1,0,1]]);
  assert.doesNotMatch(JSON.stringify(book.snapshot()),/private|"tokens":-10/);
  assert.doesNotMatch(report(results),/Токены · (?:private|-10)/);
});

test('the ledger keeps unpriced single-request tokens and supports older events without breakdowns',async()=>{
  const book=new Ledger(1);
  await book.reserve(.25,'unpriced',{profile:'a',provider:'anthropic',model:'model-a'});
  await book.settle(null,'unpriced',{total_tokens:1112});
  const state=book.snapshot();
  assert.deepEqual(rows(state),[['a',1,1112,0,0,1]]);
  state.events.push({type:'model.reconciled',requestId:'unpriced',costUsd:.125});
  assert.deepEqual(rows(state),[['a',1,1112,0,.125,0]]);
  delete state.events[1].tokens;
  assert.deepEqual(rows(state),[['a',1,0,1,.125,0]]);
});

test('a supplied total cannot release an incomplete or inconsistent comparison reservation',async()=>{
  for(const costUsd of [null,.125,1e-10]){
    const book=new Ledger(1);
    await book.reserve(.5,'comparison');
    await book.settle(.125,'comparison',{parts:[
      {profile:'a',costUsd:.125,tokens:18,text:'private completion'},
      {profile:'b',costUsd,tokens:-2,error:'private failure'}
    ]});
    const state=book.snapshot();
    assert.equal(state.unknown,true);
    assert.equal(state.spent,0);
    assert.equal(state.pending,'comparison');
    assert.doesNotMatch(JSON.stringify(state),/private|"tokens":-2/);
    await assert.rejects(book.settle(.25,'comparison'),/No matching unsettled request/);
  }
});

test('report displays measured TTFT including zero and distinguishes absent timing',()=>{
  for(const ttftMs of [0,17,null,undefined]){
    const text=report([{model:'test',provider:'responses',costUsd:null,performance:{ttftMs}}]);
    assert.match(text,ttftMs==null?/TTFT не измерено/:new RegExp('TTFT '+ttftMs+' мс'));
    assert.match(text,/холодный старт не измерен/);
    assert.doesNotMatch(text,/TTFT и холодный старт не измерены/);
  }
});

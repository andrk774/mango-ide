'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {WorkbenchStore,newPlan}=require('../workbench-store');
const {chunks,selectChunks}=require('../review-chunks');
const {endpoint}=require('../model-settings');
test('plans and histories survive restart and remain isolated by workspace',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-workbench-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const a=new WorkbenchStore(dir,path.join(dir,'a')),b=new WorkbenchStore(dir,path.join(dir,'b'));
  const plan=newPlan({title:'Fix API',steps:['Inspect','Change','Test'],files:['app.js'],checks:['npm test']});
  await a.update(s=>{s.plans.push(plan);s.history.push({id:'history',messages:[]});});
  await a.update(s=>{s.plans[0].steps[1].status='doing';});
  assert.equal((await new WorkbenchStore(dir,path.join(dir,'a')).read()).plans[0].steps[1].status,'doing');assert.equal((await b.read()).history.length,0);
  assert.throws(()=>newPlan({title:'x',steps:[]}),/План/);
});
test('concurrent workbench windows cannot silently overwrite each other',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-lock-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const a=new WorkbenchStore(dir,dir),b=new WorkbenchStore(dir,dir);let finish,entered;const started=new Promise(r=>entered=r);
  const first=a.update(async s=>{entered();await new Promise(r=>finish=r);s.history.push({id:'one'});});await started;
  await assert.rejects(b.update(s=>s.history.push({id:'two'})),/другим окном/);finish();await first;assert.deepEqual((await b.read()).history,[{id:'one'}]);
});
test('selected diff fragments preserve unselected lines, CRLF, additions and deletion',()=>{
  const a='first\r\nkeep\r\nlast',b='new\r\nkeep\r\nend';const changes=chunks(a,b);assert.equal(changes.length,2);assert.equal(selectChunks(a,changes,[0]),'new\r\nkeep\r\nlast');assert.equal(selectChunks(a,changes,[0,1]),b);
  assert.equal(selectChunks('a\nb\n',chunks('a\nb\n','b\n'),[0]),'b\n');assert.equal(selectChunks('',chunks('','added'),[0]),'added');assert.throws(()=>selectChunks(a,changes,[0,0]));
});
test('local model endpoints cannot resolve to remote or credential-bearing destinations',()=>{
  assert.equal(endpoint('http://127.0.0.1:11434/v1',true),'http://127.0.0.1:11434/v1');for(const value of ['http://example.org/v1','http://localhost.evil/v1','http://user:password@localhost/v1','file:///tmp/model'])assert.throws(()=>endpoint(value,true));assert.throws(()=>endpoint('http://localhost/v1',false));
});
test('plan capacity never silently evicts a prerequisite from the queue',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-plan-capacity-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const store=new WorkbenchStore(dir,dir);
 await store.update(s=>{s.plans=Array.from({length:100},(_,i)=>newPlan({title:'Task '+i,steps:['Inspect']}));s.plans[99].dependencies=[s.plans[0].id];});const before=(await store.read()).plans;
 await assert.rejects(store.update(s=>s.plans.push(newPlan({title:'Overflow',steps:['Inspect']}))),/100/);assert.deepEqual((await store.read()).plans,before);
});
test('workbench recovers a dead writer without losing committed history or removing unknown locks',async t=>{
 const {execFile}=require('node:child_process'),{promisify}=require('node:util');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-workbench-crash-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const store=new WorkbenchStore(dir,dir);
 await store.update(s=>s.history.push({id:'saved'}));
 const code="const {WorkbenchStore}=require(process.argv[1]);new WorkbenchStore(process.argv[2],process.argv[2]).update(s=>{s.history=[];process.exit(23)}).catch(()=>process.exit(24))";
 await assert.rejects(promisify(execFile)(process.execPath,['-e',code,require.resolve('../workbench-store'),dir]),e=>e.code===23);
 await store.update(s=>s.history.push({id:'after-crash'}));assert.deepEqual((await store.read()).history,[{id:'saved'},{id:'after-crash'}]);
 await fs.writeFile(store.file+'.lock','');await assert.rejects(store.update(s=>{s.history=[];}),/блокировки/);assert.equal(await fs.readFile(store.file+'.lock','utf8'),'');
 assert.equal((await store.read()).history.length,2);
});

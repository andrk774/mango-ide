'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {probe}=require('../model-probe'),{Registry}=require('../integrations'),{Workspace}=require('../../../packages/core/workspace.cjs');
test('model catalogue probe sends no generation request and separates availability from capabilities',async()=>{
 let request;const result=await probe({localModel:true,providerKind:'openai',endpoint:'http://127.0.0.1:11434/v1',model:'local'},'cloud-key',{fetch:async(url,options)=>{request={url,options};return new Response(JSON.stringify({data:[{id:'local'}]}));}});
 assert.equal(request.options.method,'GET');assert.equal(request.options.headers.Authorization,undefined);assert.equal(result.modelAvailable,true);assert.equal(result.generationTested,false);assert.equal(result.capabilities.toolCalling,'not_tested');
});
test('integration registry never invokes an adapter without its exact capability grant',async()=>{
 let calls=0;const registry=new Registry({gitea:['read_tasks']});registry.register('gitea',{read_tasks:async()=>calls++,create_task:async()=>calls++});await registry.call('gitea','read_tasks');await assert.rejects(registry.call('gitea','create_task'));assert.equal(calls,1);
});
test('saved editor buffers remain saved while real project evaluation keeps tests immutable',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-evaluation-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.writeFile(path.join(root,'app.py'),'x=1\n');await fs.writeFile(path.join(root,'test_app.py'),'assert True\n');
 const workspace=new Workspace(root,{buffers:()=>({'app.py':{text:'x=1\n',version:1,dirty:false}})});assert.equal((await workspace.read('app.py')).dirty,false);
 const suite=await require('../evaluation').prepare(workspace,{id:'real-project',prompt:'Improve x',editable:['app.py'],tests:['test_app.py'],command:['python','test_app.py'],sourceSha:'a'.repeat(40)});assert.equal(suite.cases[0].files['test_app.py'],'assert True\n');assert.deepEqual(suite.cases[0].editable,['app.py']);
 await assert.rejects(require('../evaluation').prepare(workspace,{id:'bad',prompt:'x',editable:['app.py'],tests:['app.py'],command:['python','app.py']}));
});
test('handoff retains the same request after a lost response and removes it only after acknowledgement',async t=>{
 const {WorkbenchStore}=require('../workbench-store'),{send}=require('../handoff');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-outbox-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const store=new WorkbenchStore(root,root),w={store:()=>store},v={window:{showInformationMessage:async()=>{}}},value={request_id:'same-request',project:{source_sha:'a'.repeat(40)},task:{prompt:'A task'}};
 await assert.rejects(send(w,{request:async()=>{throw Error('response lost');}},value,v));assert.deepEqual((await store.read()).handoffOutbox,[value]);
 let sent;const client={request:async(_method,_route,envelope)=>{sent=envelope;return {id:'remote-task',state:'queued'};}};
 await send(w,client,(await store.read()).handoffOutbox[0],v);assert.equal(sent.request_id,value.request_id);assert.deepEqual((await store.read()).handoffOutbox,[]);assert.equal((await store.read()).history.length,1);
});

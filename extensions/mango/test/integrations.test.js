'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {MangoCodeClient,taskData,taskDraft,scenarios}=require('../mango-code');
const {download}=require('../release-manager');
const {localUrl,capture}=require('../visual-check');
test('Mango Code session follows actual login/tasks/logout contract and forbids redirects',async()=>{
  const calls=[];const client=new MangoCodeClient('http://127.0.0.1:8088',{fetch:async(url,options)=>{
    calls.push({url,...options});if(url.endsWith('/session')&&options.method==='POST')return new Response('{}',{headers:{'set-cookie':'mango_session=session-id; HttpOnly; Path=/'}});
    assert.equal(options.headers.Cookie,'mango_session=session-id');return new Response('[]');
  }});
  await client.login('synthetic-token-for-testing');await client.request('GET','/api/tasks');await client.close();assert.equal(client.cookie,'');assert.equal(calls.length,3);assert.equal(calls[2].method,'DELETE');assert(calls.every(c=>c.redirect==='error'));assert(!JSON.stringify(calls[1]).includes('synthetic-token-for-testing'));
});
test('task creation is not retried on an ambiguous transport failure',async()=>{
  let calls=0;const client=new MangoCodeClient('https://code.example.org',{fetch:async()=>{calls++;throw Error('private token');}});await assert.rejects(client.request('POST','/api/tasks',{}),e=>!e.message.includes('private token'));assert.equal(calls,1);assert.throws(()=>taskData({kind:'fix'}));
});
test('Mango Code drafts keep plans read-only and separate explicit CI or fix publication',()=>{
  for(const scenario of scenarios){const draft=taskData(taskDraft(scenario,['AGENTS.md']));assert.equal(draft.workflow,scenario.workflow);if(draft.workflow==='plan')assert.equal(draft.kind,'question');if(draft.kind==='ci')assert.deepEqual(draft.project_rules,[]);}
  assert.throws(()=>taskData({...taskDraft(scenarios[0]),kind:'fix'}),/Несовместимые/);
  assert.throws(()=>taskData({...taskDraft(scenarios[0]),project_rules:['AGENTS.md','AGENTS.md']}),/правил/);
});
test('release download commits only bytes matching published digest and size',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-release-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const bytes=Buffer.from('synthetic package'),asset={name:'Mango.zip',size:bytes.length,digest:'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex'),browser_download_url:'https://github.com/andrk774/mango-ide/releases/download/test/Mango.zip'};
  const file=await download(asset,dir,{fetch:async()=>new Response(bytes)});assert.deepEqual(await fs.readFile(file),bytes);
  await assert.rejects(download({...asset,name:'bad.zip'},dir,{fetch:async()=>new Response('wrong')}),/совпадает/);assert(!((await fs.readdir(dir)).some(x=>x.includes('bad')||x.endsWith('.part'))));
  await assert.rejects(download({...asset,browser_download_url:'https://example.org/package'},dir),/источник/);
});
test('visual capture fixes viewport, closes browser and restricts requests to local URLs',async()=>{
  let closed=false,routeHook,shot,options;
  const chromium={launch:async()=>({newContext:async opts=>{options=opts;return {route:async(_pattern,fn)=>routeHook=fn,newPage:async()=>({goto:async()=>{},evaluate:async()=>[],screenshot:async value=>{shot=value;return Buffer.from("fixture png");}})};},close:async()=>closed=true})};
  await capture({url:'http://127.0.0.1:3000/app',executablePath:'chromium',output:'/tmp/test.png',chromium});assert.equal(options.viewport.width,1280);assert.equal(shot.animations,'disabled');assert(closed);
  let blocked=false;await routeHook({request:()=>({url:()=> 'https://example.org'}),abort:()=>blocked=true});assert(blocked);assert.throws(()=>localUrl('http://localhost.evil/'));
});

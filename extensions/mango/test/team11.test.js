'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {request,decode,generate,localOllama,register}=require('../team11');
const manifest=require('../package.json');
const order={provider:'kimi',prompt:'задача',context:'контекст',limit:350,model:'kimi-k2.5'};
test('Kimi connector isolates secrets and disables thinking for the short response mode',async t=>{
 const fake='fake-token-for-tests';
 const req=request(order,fake);
 assert.equal(req.url,'https://api.moonshot.ai/v1/chat/completions');
 assert.equal(req.headers.Authorization,'Bearer '+fake);
 assert.equal(req.body.thinking.type,'disabled');
 assert.ok(!JSON.stringify(req.body).includes(fake));
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(url,req.url);assert.equal(options.redirect,'error');
   return new Response(JSON.stringify({choices:[{message:{content:'ответ'}}],usage:{total_tokens:142}}));
 });
 assert.deepEqual(await generate(order,fake,null,new AbortController().signal),{text:'ответ',tokens:142});
});
test('Anthropic, Yandex and local-only selection',()=>{
 const a=request({...order,provider:'claude'},'abc');
 assert.equal(a.headers['x-api-key'],'abc');assert.ok(a.body.system);assert.equal(a.body.messages.length,1);
 const y=request({...order,provider:'yandex'},'xyz');
 assert.equal(y.headers.Authorization,'Api-Key xyz');assert.equal(y.body.messages[0].role,'system');
 assert.equal(decode('yandex',{result:{alternatives:[{message:{text:'OK'}}],usage:{totalTokens:'70'}}}).tokens,70);
 assert.ok(localOllama('qwen2.5:1.5b'));assert.ok(!localOllama('foo:cloud'));
 assert.ok(!localOllama('../x'));assert.ok(!localOllama('x\ns'));
});
test('team panel registration, key isolation and consent gate',async()=>{
 const id=require('node:crypto').randomUUID();
 assert.ok(manifest.contributes.commands.some(c=>c.command==='mango.team11'));
 let receive,reply,open;
 const webview={asWebviewUri:x=>x,cspSource:'test',onDidReceiveMessage:fn=>{receive=fn},postMessage:m=>{reply=m}};
 const v={commands:{registerCommand:(name,fn)=>{assert.equal(name,'mango.team11');open=fn}},
   workspace:{onDidChangeWorkspaceFolders:()=>{},getConfiguration:()=>({get:()=>false})},
   window:{createWebviewPanel:()=>({onDidDispose:()=>{},webview}),showInputBox:async()=>'test-password'},
   Uri:{joinPath:(...args)=>args.join('/')},ViewColumn:{Beside:1}};
 register(v,{subscriptions:[],extensionUri:'/mango'},{root:()=>'/project',clean:x=>x});
 await open();assert.match(webview.html,/team11\.js/);assert.match(webview.html,/default-src 'none'/);
 await receive({id,action:'key',data:order});assert.equal(reply.value,true);assert.ok(!JSON.stringify(reply).includes('test-password'));
 await receive({id,action:'run',data:{...order,online:true}});assert.match(reply.error,/подтверждения/);
});

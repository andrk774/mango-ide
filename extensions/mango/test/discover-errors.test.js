'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {register}=require('../team11');

async function panel(){
 let open,receive,reply;
 const webview={asWebviewUri:x=>x,cspSource:'test',onDidReceiveMessage:fn=>{receive=fn},postMessage:m=>{reply=m}};
 const v={commands:{registerCommand:(_,fn)=>{open=fn}},workspace:{onDidChangeWorkspaceFolders:()=>{},getConfiguration:()=>({get:()=>false})},
   extensions:{getExtension:()=>null},window:{createWebviewPanel:()=>({onDidDispose:()=>{},webview})},
   Uri:{joinPath:(...args)=>args.join('/')},ViewColumn:{Beside:1}};
 register(v,{subscriptions:[],extensionUri:'/mango',globalState:{get:()=>undefined}},{root:()=>'/project',clean:x=>x});
 await open();
 return async(action,data={})=>{await receive({id:randomUUID(),action,data});return reply};
}
const json=data=>new Response(JSON.stringify(data));
test('discovery distinguishes offline, malformed and empty, recovers per service and preserves fallback',async t=>{
 let healthy=false;
 t.mock.method(globalThis,'fetch',async url=>{
   switch(new URL(url).port){
     case '11434':if(!healthy)throw Error('secret-from-network');return json({models:[
       {name:'local',size:12},{name:'x:cloud',size:10},{name:'other',size:3,remote_host:'host'}]});
     case '1234':return json(healthy?{data:[{id:'local-2'}]}:{data:'secret-from-body'});
     case '7860':return json(healthy?[{title:'local-3'}]:[]);
     case '3097':return json({base:true,catalog:{qwen:['','base']}});
     default:throw Error('offline');
   }
 });
 const rpc=await panel();
 const first=await rpc('status');
 assert.deepEqual(first.value.found,{ollama:[],studio:[],image:[]});
 assert.equal(first.value.base,true);
 assert.deepEqual(first.value.discovery,{ollama:'Сервис недоступен',studio:'Некорректный ответ сервиса',image:'Нет доступных моделей'});
 assert.doesNotMatch(JSON.stringify(first),/secret-from/);
 healthy=true;
 const fresh=await rpc('status');
 assert.deepEqual(fresh.value.found,{ollama:['local'],studio:['local-2'],image:['local-3']});
 assert.deepEqual(fresh.value.discovery,{});
});
test('invalid JSON, bad entries and HTTP errors are redacted even on recheck before generation',async t=>{
 let attempts=0;
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
   if(opts.method!=='GET'){attempts++;throw Error('unexpected generation')}
   switch(new URL(url).port){
     case '11434':return new Response('secret-invalid-json');
     case '1234':return new Response('secret-server',{status:503});
     case '7860':return json([{title:'valid'},null]);
     default:throw Error('offline');
   }
 });
 const rpc=await panel();
 const status=await rpc('status');
 assert.deepEqual(status.value.discovery,{ollama:'Некорректный ответ сервиса',studio:'Сервис недоступен',image:'Некорректный ответ сервиса'});
 assert.doesNotMatch(JSON.stringify(status),/secret-invalid-json|secret-server/);
 const order={prompt:'test',context:'',model:'valid',limit:80};
 for(const [provider,reason] of [['ollama','Некорректный ответ сервиса'],['studio','Сервис недоступен'],['sd','Некорректный ответ сервиса']]){
   const reply=await rpc('run',{...order,provider});
   assert.equal(reply.error,reason);
 }
 assert.equal(attempts,0);
});

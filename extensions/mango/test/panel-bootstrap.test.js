'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {bootScript}=require('../panel-bootstrap');
const {parseMessage}=require('../policy');
function fixture(){
 const nodes=new Map(),listeners={},messages=[];let timeout;
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,{hidden:id==='panel-error',disabled:false,textContent:'',addEventListener(type,fn){this[type]=fn;}});return nodes.get(id);}};
 const window={addEventListener(type,fn){listeners[type]=fn;}};
 const context={window,document,crypto:{randomUUID:()=>require('node:crypto').randomUUID()},acquireVsCodeApi:()=>({postMessage:m=>messages.push(m)}),setTimeout(fn){timeout=fn;return 1;},clearTimeout(){timeout=null;}};
 vm.runInNewContext(bootScript,context);
 return {window,nodes,listeners,messages,expire(){timeout?.();},get timerActive(){return !!timeout;}};
}
test('missing panel asset produces visible error, stops latest task once and permits only explicit reload',()=>{
 const f=fixture();f.listeners.message({data:{version:1,type:'state',data:{taskId:'task-42'}}});
 f.listeners.error();f.expire();
 assert.equal(f.nodes.get('panel-error').hidden,false);assert.match(f.nodes.get('state').textContent,/не загрузилась/);
 assert.equal(f.nodes.get('send').disabled,true);assert.equal(f.messages.length,1);assert.equal(f.messages[0].type,'stop');assert.equal(f.messages[0].taskId,'task-42');
 f.nodes.get('panel-retry').click();assert.deepEqual(f.messages.map(m=>m.type),['stop','reload']);
 for(const message of f.messages)assert.equal(parseMessage(message),message);
});
test('normal panel boot clears watchdog; later rendering failure still stops without resending task',()=>{
 const f=fixture();f.window.mangoBoot.ready();assert.equal(f.timerActive,false);f.expire();assert.equal(f.messages.length,0);
 f.listeners.unhandledrejection();assert.equal(f.nodes.get('panel-error').hidden,false);assert.deepEqual(f.messages.map(m=>m.type),['stop']);
});

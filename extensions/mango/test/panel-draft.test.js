'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'../media/panel.js'),'utf8');
function open(shared){
 const nodes=new Map(),messages=[];
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,{value:'',selectionStart:0,selectionEnd:0,addEventListener(type,fn){this[type]=fn;},setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}});return nodes.get(id);}};
 const api={getState:()=>shared.value,setState:value=>{shared.value=JSON.parse(JSON.stringify(value));},postMessage:message=>messages.push(message)};
 vm.runInNewContext(script,{document,window:{mangoBoot:{api,ready(){}},addEventListener(){}},crypto:{randomUUID:()=>require('node:crypto').randomUUID()}});
 return {prompt:document.getElementById('prompt'),form:document.getElementById('form'),messages};
}
test('draft and selection survive destroyed webview without sending a model request',()=>{
 const shared={},first=open(shared);first.prompt.value='Fix café 日本語\n  keep spacing  ';first.prompt.selectionStart=4;first.prompt.selectionEnd=9;first.prompt.input();
 for(let cycle=0;cycle<20;cycle++){const next=open(shared);assert.equal(next.prompt.value,first.prompt.value);assert.equal(next.prompt.selectionStart,4);assert.equal(next.prompt.selectionEnd,9);assert.deepEqual(next.messages.map(x=>x.type),['ready']);}
});
test('submitted draft is cleared from restored state and whitespace-only draft is retained',()=>{
 const shared={},first=open(shared);first.prompt.value='task';first.prompt.input();first.form.submit({preventDefault(){}});assert.equal(open(shared).prompt.value,'');assert.deepEqual(first.messages.map(x=>x.type),['ready','send']);
 first.prompt.value='  ';first.prompt.input();first.form.submit({preventDefault(){}});assert.equal(open(shared).prompt.value,'  ');assert.equal(first.messages.length,2);
});
test('invalid persisted state cannot inject code or exceed prompt limit',()=>{
 assert.equal(open({value:{version:1,draft:{bad:true}}}).prompt.value,'');assert.equal(open({value:{version:1,draft:'x'.repeat(9000)}}).prompt.value.length,8000);
 const text='<script>throw 1</script>';assert.equal(open({value:{version:1,draft:text}}).prompt.value,text);
});

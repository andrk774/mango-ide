'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'../media/panel.js'),'utf8');
function open(shared){
 const nodes=new Map(),messages=[];
 const element=()=>({value:'',selectionStart:0,selectionEnd:0,children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},addEventListener(type,fn){this[type]=fn;},setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}});
 const document={createElement:element,getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);}};
 const api={getState:()=>shared.value,setState:value=>{shared.value=JSON.parse(JSON.stringify(value));},postMessage:message=>messages.push(message)};
 let receive;const context={document,window:{mangoBoot:{api,ready(){}},addEventListener(type,listener){if(type==='message')receive=listener;}},crypto:{randomUUID:()=>require('node:crypto').randomUUID()}};
 vm.runInNewContext(script,context);
 return {prompt:document.getElementById('prompt'),form:document.getElementById('form'),messages,renderOutcome:outcome=>receive({data:{version:1,type:'state',data:{outcome,messages:[],proposals:[]}}}),outcome:document.getElementById('outcome')};
}
test('historical checks remain visible but are not presented as current verification',()=>{
 const panel=open({});panel.renderOutcome({status:'verified',historical:true,summary:{checks:[{result:{passed:true}}]}});
 let card=panel.outcome.children[0];assert.equal(card.className,'outcome historical');assert.match(card.children[0].textContent,/Сохранённый результат/);assert.match(card.children[1].textContent,/текущих файлов не запускались/);assert.match(card.children.at(-1).textContent,/пройдена/);
 panel.renderOutcome({status:'verified'});card=panel.outcome.children[0];assert.equal(card.className,'outcome verified');assert.equal(card.children[0].textContent,'Проверки пройдены');
});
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
test('task spend stays separate from the last call and unknown charges are not displayed as zero',()=>{
 const panel=open({});
 const report=outcome=>{
   panel.renderOutcome(outcome);
   return panel.outcome.children[0].children.map(n=>n.textContent).join(' ');
 };
 const complete=report({steps:3,usage:{total_tokens:120,cache_read_input_tokens:21,cache_creation_input_tokens:4},lastStepUsage:{total_tokens:10},taskCostUsd:.025,budget:{spent:1}});
 assert.match(complete,/За задачу · 120 токенов · \$0\.025/);
 assert.match(complete,/из кэша 21 токен · запись в кэш 4 токена/);
 assert.match(complete,/Последний запрос · 10 токенов/);
 const partial=report({steps:2,usage:{total_tokens:null,knownTokens:90},lastStepUsage:null,knownCostUsd:.125,taskCostUsd:null});
 assert.match(partial,/не менее 90 токенов/);
 assert.match(partial,/стоимость требует сверки/);
 assert.doesNotMatch(partial,/\$0\.0000|Последний запрос/);
 assert.doesNotMatch(report({steps:1,usage:{total_tokens:3}}),/За задачу/);
});

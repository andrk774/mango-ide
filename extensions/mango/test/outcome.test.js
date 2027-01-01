'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),Module=require('node:module');
let root='',text='export const value=1;',version=1;const uri=file=>({scheme:'file',fsPath:file});
const document={get uri(){return uri(path.join(root,'a.ts'));},getText:()=>text,get version(){return version;},isDirty:true};
const config={model:'synthetic',endpoint:'https://api.openai.com/v1',budget:1,inputPrice:1,outputPrice:1,dockerPath:'docker'};
const vscode={workspace:{isTrusted:true,get workspaceFolders(){return [{uri:uri(root)}];},get textDocuments(){return [document];},getConfiguration:()=>({get:(name,fallback)=>config[name]??fallback})},window:{get activeTextEditor(){return {document};},showWarningMessage:async()=> 'Удалить'}};
const old=Module._load;Module._load=function(name,...args){return name==='vscode'?vscode:old.call(this,name,...args);};const {Assistant}=require('../extension');Module._load=old;
test('desktop run forwards fresh dirty buffers and persists structured outcome',async()=>{
 root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-outcome-'));await fs.writeFile(path.join(root,'a.ts'),text);const storage=path.join(root,'.state');
 try{
  const assistant=new Assistant({globalStorageUri:{fsPath:storage}});await assistant.restorePromise;assistant.key='synthetic-key';assistant.mode='auto';let captured,calls=0;
  const outcome={status:'incomplete',reason:'model_call_limit',steps:4,summary:{modelCalls:4,proposed:['proposal'],applied:[],checks:[]},budget:{spent:.01,limit:1}};
  assistant.core=()=>({DockerExecutor:class{},createSession:options=>{captured=options;calls++;return {budget:outcome.budget,async run(_prompt,_names,listener){listener({type:'progress',data:{modelCalls:4,maxCalls:4,remainingCalls:0}});listener({type:'context',data:[{path:'related.ts',dirty:false}]});listener({type:'outcome',data:outcome});return outcome;}};}});
  const [returned,duplicate]=await Promise.all([assistant.run('Prepare changes'),assistant.run('Concurrent duplicate')]);assert.equal(calls,1);assert.equal(duplicate,undefined);assert.equal(returned.status,'incomplete');assert.equal(assistant.state,'Задача не завершена');assert.equal(captured.checkLanguage,'typescript');assert.equal(captured.allowApply,true);assert.equal(captured.allowChecks,true);assert.equal(assistant.progress.remainingCalls,0);assert(assistant.contextNames.some(c=>c.path==='related.ts'));
  text='changed after preparation';version++;assert.equal((await captured.buffers())['a.ts'].text,text);
  const restored=new Assistant({globalStorageUri:{fsPath:storage}});await restored.restorePromise;assert.equal(restored.running,false);assert.equal(restored.session,null);assert.equal(restored.lastOutcome.status,'incomplete');assert.equal(restored.lastOutcome.historical,true);
  await restored.clear();assert.equal(restored.lastOutcome,null);assert.equal(JSON.parse(await fs.readFile(path.join(storage,'history.json'),'utf8')).lastOutcome,null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('review desktop session does not grant apply or Docker execution',async()=>{
 root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-review-'));await fs.writeFile(path.join(root,'a.ts'),text);
 try{const assistant=new Assistant({globalStorageUri:{fsPath:path.join(root,'.state')}});await assistant.restorePromise;assistant.key='synthetic-key';let captured;assistant.core=()=>({DockerExecutor:class{},createSession:options=>{captured=options;return {async run(){return {status:'proposed',summary:{proposed:['p'],applied:[],checks:[]}};}};}});await assistant.run('Propose a fix');assert.equal(captured.allowApply,false);assert.equal(captured.allowChecks,false);assert.equal(assistant.state,'Ожидается решение');}finally{await fs.rm(root,{recursive:true,force:true});}
});
test('reconciliation asks for one combined provider bill for the entire comparison',async t=>{
 root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-reconcile-group-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const assistant=new Assistant({globalStorageUri:{fsPath:path.join(root,'.state')}});
 await assistant.restorePromise;
 const prompts=[],values=['0.18','receipt 1'],oldInput=vscode.window.showInputBox,oldWarning=vscode.window.showWarningMessage;
 t.after(()=>{vscode.window.showInputBox=oldInput;vscode.window.showWarningMessage=oldWarning;});
 vscode.window.showInputBox=async({prompt})=>{prompts.push(prompt);return values.shift();};
 vscode.window.showWarningMessage=async message=>{prompts.push(message);return 'Подтвердить сверку';};
 let confirmed;
 assistant.core=()=>({Ledger:class{
  async reconciliation(){return {recoverable:true,requestId:'batch',lockNonce:'nonce',partCount:2,knownUsd:.11};}
  async reconcile(data){confirmed=data;}
 }});
 await assistant.reconcileBudget();
 assert.match(prompts[0],/общую сумму.*всё сравнение/);
 assert.match(prompts[0],/0\.11/);
 assert.match(prompts[2],/всё сравнение/);
 assert.equal(confirmed.amountUsd,.18);
});

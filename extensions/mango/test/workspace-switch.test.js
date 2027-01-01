'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const file=fsPath=>({scheme:'file',fsPath,toString:()=>fsPath});
const noop=()=>({dispose(){}});
class Emitter {
  event=listener=>{this.listener=listener;return noop();};
  fire(value){this.listener?.(value);}
  dispose(){this.listener=null;}
}
const vscode={EventEmitter:Emitter,WorkspaceEdit:class{},Uri:{file,parse:text=>({scheme:'mango-preview',toString:()=>text}),joinPath:path.join}};
const load=Module._load;
Module._load=function(name,...args){return name==='vscode'?vscode:load.call(this,name,...args);};
const {activate,Assistant}=require('../extension');
Module._load=load;

async function setup(t){
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'mango-switch-')));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,'one'),other=path.join(dir,'two');
  await fs.mkdir(root);await fs.mkdir(other);
  let assistant,provider,receive;
  const folders=new Emitter(),states=[],subscriptions=[];
  vscode.window={registerWebviewViewProvider(_,a){assistant=a;return noop();}};
  vscode.workspace={isTrusted:true,workspaceFolders:[{uri:file(root)}],textDocuments:[],
    getConfiguration:()=>({get:(key,fallback)=>key==='localModel'?true:fallback}),
    onDidChangeWorkspaceFolders:folders.event,
    registerTextDocumentContentProvider(scheme,value){assert.equal(scheme,'mango-preview');provider=value;return noop();}};
  vscode.commands={registerCommand:noop,executeCommand:async()=>{}};
  // Exercise activation and the actual provider/listener without starting unrelated subsystems.
  t.mock.method(Assistant.prototype,'recoverChecks',async()=>{});
  const modules=new Set(['./screen31','./codex-review','./team11','./workbench','./developer','./tools']);
  const stub=t.mock.method(Module,'_load',function(name,...args){
    return modules.has(name)?{register(){}}:load.call(this,name,...args);
  });
  try{activate({globalStorageUri:file(path.join(dir,'store')),extensionUri:dir,subscriptions});}
  finally{stub.mock.restore();}
  await assistant.restorePromise;
  assistant.workbench={indexCache:new Map(),report:null};
  assistant.resolveWebviewView({webview:{asWebviewUri:x=>x,postMessage:m=>states.push(m.data),
    onDidReceiveMessage:fn=>{receive=fn;return noop();}}});
  t.after(()=>subscriptions.forEach(item=>item.dispose()));
  const change=(next=other)=>{vscode.workspace.workspaceFolders=[{uri:file(next)}];folders.fire();};
  return {a:assistant,root,provider,receive,states,change};
}
const proposal={files:[{operation:'create',path:'new.js',content:'old project text'}]};
test('switching folders clears previews, refreshes open virtual documents and permits reused request IDs',async t=>{
  const {a,provider,receive,states,change}=await setup(t);
  const {proposalId}=await a.prepare(proposal);
  await a.diff(proposalId);
  const uri=vscode.Uri.parse('mango-preview:/'+proposalId+'/0/after');
  assert.equal(provider.provideTextDocumentContent(uri),'old project text');
  vscode.workspace.textDocuments=[{uri},{uri:file('ordinary.js')}];
  const refreshed=[];
  provider.onDidChange?.(u=>refreshed.push([u.toString(),provider.provideTextDocumentContent(u)]));
  const message={version:1,type:'mode',taskId:a.taskId,requestId:'request',mode:'review'};
  receive(message);await a.chain;
  assert(a.seen.has('request'));
  a.mode='auto';a.key='synthetic';a.requestBuffers={'one.js':{text:'old'}};a.progress={remainingCalls:1};
  a.session={budget:{spent:1},cancel(){}};
  a.stop();
  assert.equal(a.previews.size,2);assert(a.seen.has('request'));
  const count=states.length;
  change();
  assert.equal(a.previews.size,0);assert.equal(a.seen.size,0);assert.equal(a.proposals.size,0);
  assert.equal(provider.provideTextDocumentContent(uri),'');assert.deepEqual(refreshed,[[uri.toString(),'']]);
  assert.equal(a.mode,'review');assert.equal(a.key,'synthetic');assert(!a.requestBuffers?.['one.js']);
  assert.notEqual(a.taskId,message.taskId);
  assert.equal(states.length,count+1);assert.equal(states.at(-1).budget,null);assert.equal(states.at(-1).progress,null);
  receive(message);await a.chain;assert.equal(a.seen.size,0);
  const newMessage={...message,taskId:a.taskId};
  receive(newMessage);await a.chain;assert(a.seen.has('request'));
  const published=states.length;
  receive(newMessage);await a.chain;assert.equal(states.length,published);
});
test('a switch during a multi-file diff or proposal cannot refill the cleared caches',async t=>{
  const {a,change,root}=await setup(t);
  const {proposalId}=await a.prepare({files:[...proposal.files,{operation:'create',path:'two.js',content:'other'}]});
  vscode.commands.executeCommand=async()=>change();
  await assert.rejects(a.diff(proposalId),/Проект изменился/);
  const preparing=a.prepare(proposal);
  change(root);
  await assert.rejects(preparing,/Проект изменился/);
  assert.equal(a.previews.size,0);assert.equal(a.proposals.size,0);
});
test('a switch while reading a recovery checkpoint prevents displaying its preview',async t=>{
  const {a,root,change}=await setup(t);
  const {proposalId}=await a.prepare(proposal);
  await a.writeJournal(proposalId,a.proposals.get(proposalId),'prepared');
  await fs.writeFile(path.join(root,'new.js'),proposal.files[0].content);
  vscode.window.showQuickPick=async choices=>choices[0];
  vscode.workspace.openTextDocument=async()=>{change();return {version:1,getText:()=>proposal.files[0].content};};
  const diff=t.mock.method(vscode.commands,'executeCommand');
  await assert.rejects(a.recover(),/Проект изменился/);
  assert.equal(a.previews.size,0);assert.equal(diff.mock.callCount(),0);
});
test('old queued panel actions and an outstanding permission dialog cannot affect a new workspace',async t=>{
  const {a,receive,change}=await setup(t);
  const opened=Promise.withResolvers(),answer=Promise.withResolvers();
  vscode.window.showWarningMessage=()=>{opened.resolve();return answer.promise;};
  const message={version:1,type:'mode',taskId:a.taskId,requestId:'first',mode:'auto'};
  receive(message);await opened.promise;
  receive({...message,requestId:'queued'});const oldQueue=a.chain;
  change();answer.resolve('Разрешить');await oldQueue;
  assert.equal(a.mode,'review');assert.equal(a.seen.size,0);
});
test('late provider callbacks cannot restore data after switching away and back',async t=>{
  const {a,change,root}=await setup(t);
  const started=Promise.withResolvers(),done=Promise.withResolvers();
  let options,emit,cancelled=false;
  a.core=()=>({DockerExecutor:class{},createSession(config){
    options=config;
    return {cancel(){cancelled=true;},run(_prompt,_names,listener){emit=listener;started.resolve();return done.promise;}};
  }});
  const run=a.run('old task');await started.promise;
  change();change(root);assert(cancelled);
  emit({type:'outcome',data:{status:'proposed'}});
  assert.equal(a.lastOutcome,null);
  await assert.rejects(options.onProposal(proposal),/Проект изменился/);
  assert.equal(a.proposals.size,0);assert.deepEqual(a.messages,[]);
  const current=Promise.withResolvers(),finish=Promise.withResolvers();
  a.core=()=>({DockerExecutor:class{},createSession:()=>({cancel(){},run(){current.resolve();return finish.promise;}})});
  a.workbench.record=async()=>{};
  const next=a.run('new task');await current.promise;
  emit({type:'text',data:'old stream'});
  done.resolve({status:'completed',text:'old reply'});await run;
  assert.equal(a.running,true);assert.equal(a.lastOutcome,null);
  assert.deepEqual(a.messages.map(m=>m.text),['new task','']);
  finish.resolve({status:'completed',text:'new reply'});await next;
  assert.equal(a.running,false);assert.equal(a.messages.at(-1).text,'new reply');
});

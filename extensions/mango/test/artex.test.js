'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises');
const os=require('node:os'),path=require('node:path'),Module=require('node:module');
const core=require('../../../packages/core/index.cjs');
const {parseMessage}=require('../policy'),{open}=require('../assistant-hub');
const file=fsPath=>({scheme:'file',fsPath,toString:()=>fsPath});
const vscode={Uri:{file,parse:x=>x},window:{},workspace:{},commands:{}};
const old=Module._load;
Module._load=function(name,...args){return name==='vscode'?vscode:old.call(this,name,...args);};
const {Assistant}=require('../extension');
Module._load=old;

async function setup(t){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mango-artex-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const root=path.join(temp,'project'),source=path.join(root,'sum.js');
  await fs.mkdir(root);await fs.writeFile(source,'// disk');
  const document={uri:file(source),version:5,isDirty:true,getText:()=>'function sum(a,b){\n  return a-b;\n}\n'};
  const config={localModel:true,budget:5,model:'fake',fixModel:'fix',explainModel:'explain'};
  const selection={isEmpty:false,start:{line:1,character:2},end:{line:2,character:0}};
  const calls=[],options=[],responses=[],commands=[];
  vscode.window={activeTextEditor:{document,selection},showWarningMessage:async()=>undefined};
  vscode.workspace={isTrusted:true,workspaceFolders:[{uri:file(root)}],textDocuments:[document],
    openTextDocument:async()=>document,getConfiguration:()=>({get:(key,fallback)=>config[key]??fallback})};
  vscode.commands.executeCommand=async(...args)=>commands.push(args);
  const assistant=new Assistant({globalStorageUri:{fsPath:path.join(temp,'store')}});
  await assistant.restorePromise;
  const provider={local:true,ceiling:()=>0,async complete(messages,tools){
    calls.push({system:messages[0].content,user:JSON.parse(messages[1].content),tools:tools.map(x=>x.function.name)});
    return {costUsd:0,text:'Пример ответа',toolCalls:responses.shift()||[]};
  }};
  assistant.core=()=>({...core,createSession:config=>{options.push(config);return core.createSession({...config,provider});}});
  assistant.mode='auto';
  const run=(kind,prompt='')=>assistant.startArtex({kind,prompt,binding:assistant.artex.view.id,requestId:'test'});
  return {assistant,document,root,source,run,options,commands,calls,responses};
}
test('Artex binds the original selection and dirty buffer, isolates history and offers only read tools in Explain',async t=>{
  const {assistant,run,options,commands,calls}=await setup(t);
  assistant.messages.push({role:'user',text:'Mango conversation'});
  await assistant.focus(true);
  assert.equal(commands[0][0],'mango.assistant.focus');assert.equal(calls.length,0);
  assert.equal(assistant.artex.view.scope,'Строка 2');assert.equal(assistant.artex.view.dirty,true);
  vscode.window.activeTextEditor=undefined;
  const result=await run('explain');
  assert.equal(result?.status,'completed',assistant.state);
  assert.match(calls[0].system,/You are Artex/);assert.deepEqual(calls[0].user.conversation,[]);
  assert.match(calls[0].user.prompt,/строка 2/);assert.match(calls[0].user.files[0].text,/return a-b/);
  assert.deepEqual(calls[0].tools,['list_files','read_file','search_text']);
  assert.equal(options[0].model,'explain');assert.equal(options[0].readOnly,true);
  assert.equal(assistant.messages.at(-1).assistant,'artex');
  await assert.rejects(assistant.session.invoke('propose_patch',{},'x'),/Read-only/);
  await assistant.chooseArtex(false);await assistant.run('Mango task',{mode:'review',contextPaths:[]});
  assert.doesNotMatch(calls.at(-1).system,/Artex/);assert.deepEqual(calls.at(-1).user.conversation,[{role:'user',text:'Mango conversation'}]);
});
test('Artex proposes a real review diff even when Mango Auto was enabled, declining it leaves disk untouched',async t=>{
  const {assistant,run,source,options,responses,commands}=await setup(t);
  responses.push([{id:'edit',type:'function',function:{name:'propose_patch',arguments:JSON.stringify({
    summary:'Сложение',changes:[{path:'sum.js',operation:'write',to:null,content:'function sum(a,b){return a+b;}'}]})}}]);
  await assistant.chooseArtex(true);
  const result=await run('fix','Исправь сложение');
  assert.equal(result?.status,'proposed',assistant.state);
  assert.equal(options[0].mode,'review');assert.equal(options[0].allowApply,false);assert.equal(options[0].allowChecks,false);
  assert.equal(assistant.mode,'auto');assert.equal(options[0].model,'fix');
  const [id]=result.summary.proposed;
  await assert.rejects(assistant.apply(id,false),/подтверждение/);
  await assert.rejects(assistant.session.invoke('apply_patch',{proposalId:id},'x'),/Review/);
  await assistant.apply(id,true);assert.equal(commands.at(-1)[0],'vscode.diff');
  assert.match([...assistant.previews.values()].at(-1),/a\+b/);
  assert.equal(await fs.readFile(source,'utf8'),'// disk');
});
test('Artex refuses changed, closed, stale and secret files before calling any model',async t=>{
  const {assistant,run,document,root,calls}=await setup(t);
  await assistant.chooseArtex(true);const stale=assistant.artex.view.id;
  document.version++;await assert.rejects(run('tests'),/изменился/);
  await assistant.chooseArtex(true);
  await assert.rejects(assistant.startArtex({kind:'tests',prompt:'',binding:stale}),/контекст/);
  await assert.rejects(run('constructor'),/Неизвестное/);
  await assert.rejects(assistant.dispatch({type:'send',taskId:'ui',prompt:'auto'}),/Artex/);
  document.isClosed=true;await assert.rejects(run('refactor'),/изменился/);
  document.isClosed=false;document.uri=file(path.join(root,'.env'));
  await assert.rejects(assistant.chooseArtex(true),/Секретный/);
  document.uri=file(path.resolve(root,'../outside.js'));await assert.rejects(assistant.chooseArtex(true),/путь/);
  vscode.workspace.isTrusted=false;await assert.rejects(assistant.chooseArtex(true),/доверие/);
  assert.equal(calls.length,0);
});
test('Artex write works without an editor, requires a task, and ignores paths or mode from webview',async t=>{
  const {assistant,run,options,calls}=await setup(t);vscode.window.activeTextEditor=null;
  await assistant.chooseArtex(true);
  await assert.rejects(run('write'),/Опишите/);await assert.rejects(run('fix'),/Откройте/);
  const message={version:1,type:'artexRun',taskId:'ui',requestId:'task',binding:assistant.artex.view.id,kind:'write',prompt:'Напиши пример',contextPaths:['.env'],mode:'auto'};
  assert.throws(()=>parseMessage({...message,prompt:'a'.repeat(8001)}));
  await assistant.startArtex(parseMessage(message));assert.equal(options[0].mode,'review');assert.deepEqual(calls[0].user.files,[]);
  assert.equal(assistant.accepted,'task');
});
test('Artex opens via the assistant selector',async()=>{
 const commands=[];
 await open({window:{showQuickPick:async choices=>choices.find(c=>c.startsWith('Artex'))},commands:{executeCommand:async c=>commands.push(c)}});
 assert.deepEqual(commands,['mango.artex']);
});

test('Artex handles streamed tool calls from the model adapter, explicit apply and undo of a dirty editor',async t=>{
  const {assistant,run,source,document}=await setup(t);
  const original=document.getText();
  let text=original,requests=0;
  document.getText=()=>text;document.positionAt=offset=>offset;
  vscode.Range=class{constructor(start,end){this.start=start;this.end=end;}};
  vscode.WorkspaceEdit=class{replace(uri,range,value){this.replacement={uri,range,value};}};
  vscode.workspace.applyEdit=async edit=>{
    const {uri,range,value}=edit.replacement;
    // macOS /var aliases /private/var and Windows TEMP may use an 8.3 alias.
    assert.equal(await fs.realpath(uri),await fs.realpath(source));
    assert.equal(range.start,0);assert.equal(range.end,text.length);
    text=value;document.version++;return true;
  };
  vscode.window.showWarningMessage=async()=> 'Применить';
  const fetch=async (url,init)=>{
    assert.equal(url,'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(init.headers.Authorization,undefined);
    const payload=JSON.parse(init.body);
    assert.equal(payload.model,'fix');assert.equal(payload.stream,true);
    assert.deepEqual(payload.tools.map(t=>t.function.name),['list_files','read_file','search_text','propose_patch']);
    const proposal={summary:'Исправить сумму',changes:[{operation:'write',path:'sum.js',content:original.replace('a-b','a+b'),to:null}]};
    const choice=++requests===1?{finish_reason:'tool_calls',delta:{tool_calls:[{index:0,id:'patch',function:{name:'propose_patch',arguments:JSON.stringify(proposal)}}]}}:
      {finish_reason:'stop',delta:{content:'Правка готова.'}};
    return new Response('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
  };
  assistant.core=()=>({...core,createSession:config=>core.createSession({...config,endpoint:'http://127.0.0.1:11434/v1',fetch})});
  await assistant.chooseArtex(true);
  const result=await run('fix');
  assert.equal(result?.status,'proposed',assistant.state);assert.equal(requests,2);
  assert.equal(text,original);assert.equal(assistant.messages.at(-1).text,'Правка готова.');
  await assistant.apply(result.summary.proposed[0],true);assert.match(text,/return a\+b/);
  await assistant.undo();assert.equal(text,original);assert.equal(await fs.readFile(source,'utf8'),'// disk');
});

test('Skills Hub sends a built-in prompt through the review route, never a local tool',async t=>{
  const {assistant,calls}=await setup(t);
  await assistant.focus(true);
  const msg={kind:'write',requestId:'prompt',binding:assistant.artex.view.id,prompt:'Составь письмо коллеге'};
  await assistant.startArtex(msg);
  const skill=require('../media/skills14.json').find(s=>s.id==='letter');
  assert.ok(calls[0].user.prompt.includes(skill.text));
  let output;
  vscode.workspace.openTextDocument=async params=>params;
  vscode.window.showTextDocument=async doc=>{output=doc;};
  await assistant.startArtex({...msg,requestId:'local',prompt:'Проверь JSON: {"x":42}'});
  assert.equal(calls.length,1);
  assert.equal(output.content,'{\n  "x": 42\n}');
  await assert.rejects(()=>assistant.startArtex({...msg,skill:'unknown'}),/недоступен/);
});

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const Module=require('node:module');
const {randomUUID}=require('node:crypto');
const {parseMessage}=require('../policy');

// Exercise the real profile store, desktop assistant, bounded loop and Messages
// adapter. No actual credentials, external requests, Docker or edits are needed.
test('KeyOneDay pack answers in Mango and stages a file for review without asking for USD rates',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mango-assistant-pack-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const root=path.join(tmp,'project');
  await fs.mkdir(root);
  const dialogs=[],requests=[],states=[],store=new Map();
  const uri=file=>({scheme:'file',fsPath:file,toString:()=>file});
  const dialog=async()=>{dialogs.push(true);throw Error('Unexpected setup dialog');};
  const vscode={
    Uri:{file:uri,joinPath:path.join},
    workspace:{workspaceFolders:[{uri:uri(root)}],textDocuments:[],isTrusted:true,
      getConfiguration:()=>({get:(key,fallback)=>key==='budget'?1:fallback})},
    window:{showInputBox:dialog,showQuickPick:dialog,showWarningMessage:dialog}
  };
  const original=Module._load;
  let Assistant;
  try{
    Module._load=function(name,...args){return name==='vscode'?vscode:original.call(this,name,...args);};
    ({Assistant}=require('../extension'));
  }finally{Module._load=original;}

  const secret=randomUUID(),endpoint='https://api.keyoneday.ru/v1';
  const answer='Предложил новый файл hello.txt.';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push({url,options});
    const first=requests.length===1;
    const content=first?[{type:'tool_use',id:'tool1',name:'propose_patch',input:{
      summary:'Добавить приветствие',
      changes:[{operation:'create',path:'hello.txt',content:'Привет!\n',to:null}]
    }}]:[{type:'text',text:answer}];
    return Response.json({stop_reason:first?'tool_use':'end_turn',content,usage:{input_tokens:15,output_tokens:6}});
  });
  const context={extensionUri:path.resolve(__dirname,'..'),subscriptions:[],
    globalStorageUri:uri(path.join(tmp,'state')),globalState:{get:k=>store.get(k),update:async(k,v)=>store.set(k,v)}};
  const assistant=new Assistant(context);
  await assistant.restorePromise;
  const webview={cspSource:"'self'",asWebviewUri:f=>f,onDidReceiveMessage:()=>({dispose(){}}),
    postMessage:event=>states.push(structuredClone(event.data))};
  assistant.resolveWebviewView({webview});
  assert.match(webview.html,/Подключить KeyOneDay/);
  const action={version:1,type:'keyoneday',requestId:randomUUID(),taskId:assistant.taskId};
  assert.equal(parseMessage(action).type,'keyoneday');
  assert.throws(()=>parseMessage({...action,apiKey:secret}));

  await assistant.profiles.add({billingMode:'keyoneday-pack',providerKind:'anthropic',
    localModel:false,endpoint,model:'claude-sonnet-5'},secret,false);
  const outcome=await assistant.run('Предложи файл hello.txt с приветствием');
  assert.equal(requests.length,2,assistant.state);
  for(const {url,options} of requests){
    assert.equal(url,endpoint+'/messages');
    assert.equal(options.headers['x-api-key'],secret);
    assert.equal(options.redirect,'error');
    assert.equal(JSON.parse(options.body).model,'claude-sonnet-5');
    assert(!options.body.includes(secret));
  }
  assert.deepEqual(dialogs,[]);
  assert.equal(outcome.status,'proposed');
  assert.equal(outcome.billingMode,'keyoneday-pack');
  assert.equal(outcome.taskCostUsd,null);
  assert.equal(outcome.usage.total_tokens,42);
  const panel=states.at(-1);
  assert.equal(panel.running,false);
  assert.equal(panel.messages.at(-1).text,answer);
  assert.equal(panel.outcome.usage.total_tokens,42);
  assert.equal(panel.budget,null);
  assert.equal(panel.proposals.length,1);
  assert.equal(panel.proposals[0].files[0].path,'hello.txt');
  assert(!panel.proposals[0].applied);
  assert.deepEqual(outcome.summary.applied,[]);
  await assert.rejects(fs.stat(path.join(root,'hello.txt')),{code:'ENOENT'});
  assert(!JSON.stringify([states,...store.values()]).includes(secret));
  const history=await fs.readFile(path.join(context.globalStorageUri.fsPath,'history.json'),'utf8');
  assert(!history.includes(secret));
  assert.equal(JSON.parse(history).lastOutcome.billingMode,'keyoneday-pack');
});

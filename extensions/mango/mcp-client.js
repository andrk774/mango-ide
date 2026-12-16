'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createInterface}=require('node:readline');

// One user-selected process per session. Only the operator can approve a tool call.
async function connect(program,args,{signal,cwd,timeout=12000}={}){
  signal?.throwIfAborted();
  const env={};
  for(const name of ['PATH','Path','SYSTEMROOT','SystemRoot','LANG','TMPDIR','TMP','TEMP','HOME','USERPROFILE'])if(process.env[name])env[name]=process.env[name];
  const child=spawn(program,args,{stdio:['pipe','pipe','ignore'],shell:false,windowsHide:true,cwd,env});
  let closed=false,sequence=0,pending=null,total=0;
  function close(reason=Error('Сервер MCP остановлен')){
    if(closed)return;
    closed=true;signal?.removeEventListener('abort',abort);
    if(pending){clearTimeout(pending.timer);pending.reject(reason);pending=null;}
    child.stdin.destroy();child.stdout.destroy();
    if(child.exitCode===null){
      child.kill();
      const force=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');},1000);force.unref();
      child.once('exit',()=>clearTimeout(force));
    }
  }
  const abort=()=>close(Error('Подключение MCP отменено'));
  signal?.addEventListener('abort',abort,{once:true});
  child.on('error',()=>close(Error('Не удалось запустить локальный сервер MCP')));
  child.on('exit',()=>close());child.stdin.on('error',()=>close());child.stdout.on('error',()=>close());
  child.stdout.on('data',chunk=>{total+=chunk.length;if(total>2*1024*1024)close(Error('Ответ MCP превышает лимит'));});
  const lines=createInterface({input:child.stdout});
  const send=o=>{if(!closed)child.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n');};
  lines.on('error',()=>close());
  lines.on('line',line=>{
    let value;try{value=JSON.parse(line);}catch{return close(Error('Сервер вернул некорректный JSON-RPC'));}
    if(value?.jsonrpc!=='2.0')return close(Error('Неверный протокол MCP'));
    if(value.method){
      if(value.id!=null)send(value.method==='ping'?{id:value.id,result:{}}:{id:value.id,error:{code:-32601,message:'Unsupported method'}});
      return;
    }
    if(!pending||value.id!==pending.id)return;
    const request=pending;pending=null;clearTimeout(request.timer);
    if(value.error||!value.result)request.reject(Error('Ошибка операции MCP · '+request.method));
    else request.resolve(value.result);
  });
  function request(method,params){
    if(pending||closed)return Promise.reject(Error('Подключение MCP занято или закрыто'));
    return new Promise((resolve,reject)=>{
      const id=++sequence;
      pending={id,resolve,reject,method,timer:setTimeout(()=>close(Error('Время ожидания MCP истекло')),timeout)};
      send({id,method,params});
    });
  }
  try{
    const init=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'mango-ide',version:'0.2.0'}});
    if(!['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(init.protocolVersion)||!init.capabilities?.tools)throw Error('Нет совместимого интерфейса инструментов MCP');
    send({method:'notifications/initialized'});
    const tools=[];let cursor;
    for(let i=0;i<10;i++){
      const page=await request('tools/list',cursor?{cursor}:{});
      if(!Array.isArray(page.tools))throw Error('Не получен список инструментов MCP');
      tools.push(...page.tools.filter(t=>typeof t?.name==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(t.name)));
      if(!page.nextCursor||tools.length>=256)break;
      cursor=page.nextCursor;
    }
    return {tools:tools.slice(0,256),close,async call(name,input){
      if(!tools.some(t=>t.name===name)||!input||Array.isArray(input)||typeof input!=='object'||JSON.stringify(input).length>8000)throw Error('Неверный инструмент или параметры MCP');
      const r=await request('tools/call',{name,arguments:input});
      if(r.isError)throw Error('Сервер MCP сообщил об ошибке инструмента');
      return (r.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n').slice(0,60000)||JSON.stringify(r.structuredContent||{}).slice(0,60000);
    }};
  }catch(e){close();throw e;}
}
async function open(v,a){
  const root=a.root();
  const files=await v.window.showOpenDialog({canSelectMany:false,openLabel:'Выбрать сервер MCP',filters:{'Сервер Node.js или Python':['js','cjs','mjs','py']}});
  const file=files?.[0];if(file?.scheme!=='file')return;
  const program=file.fsPath.endsWith('.py')?(process.platform==='win32'?'python':'python3'):'node';
  if(await v.window.showWarningMessage('Запустить локальный сервер MCP?',{modal:true,detail:program+' · '+file.fsPath+'\nПрограмма получит права текущего пользователя. Выбирайте только доверенный файл.'},'Запустить')!=='Запустить'||a.root()!==root)return;
  return v.window.withProgress({location:v.ProgressLocation.Notification,title:'MCP · '+path.basename(file.fsPath),cancellable:true},async(_,token)=>{
    const controller=new AbortController(),hook=token.onCancellationRequested(()=>controller.abort());
    let client;
    try{
      client=await connect(program,[file.fsPath],{signal:controller.signal,cwd:path.dirname(file.fsPath)});
      if(!client.tools.length)throw Error('Сервер не предлагает инструментов');
      const pick=await v.window.showQuickPick(client.tools.map(tool=>({label:tool.name,detail:String(tool.description||'').slice(0,200),tool})),{title:'Выберите инструмент MCP'});
      if(!pick)return;
      const value=await v.window.showInputBox({title:'Параметры JSON для '+pick.label,value:'{}',prompt:JSON.stringify(pick.tool.inputSchema||{}).slice(0,380)});
      if(!value)return;
      let input;try{input=JSON.parse(value);}catch{throw Error('Проверьте формат JSON');}
      if(a.clean(value)!==value)throw Error('Уберите приватные данные');
      if(await v.window.showWarningMessage('Выполнить '+pick.label+'?',{modal:true,detail:file.fsPath+'\n'+value},'Выполнить')!=='Выполнить'||a.root()!==root)return;
      const text=await client.call(pick.label,input);
      if(a.root()===root)await v.window.showTextDocument(await v.workspace.openTextDocument({language:'plaintext',content:a.core().redact(text,a.keys())}));
    }finally{client?.close();hook.dispose();}
  });
}
module.exports={connect,open};

'use strict';
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
function endpoint(value){
  try{
    const u=new URL(value);
    if(['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&/^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash)return u.href.replace(/\/$/,'');
  }catch{}
}
function completionText(value,suffix,before=''){
  const text=value.replace(/^```(?:[\w+-]+)?\r?\n/,'').replace(/\r?\n```\s*$/,'').replace(/\r/g,'').trimEnd();
  if(!text||text.includes('\0')||text.includes('```')||text.length>1500||text.split('\n').length>12||suffix.startsWith(text))return '';
  // A small chat model may return the whole function instead of the missing token.
  const recent=before.trimEnd().split('\n').slice(-5).map(line=>line.trim()).filter(line=>line.length>=10);
  if(recent.some(line=>text.trimStart().startsWith(line)))return '';
  return text;
}
function register(v,ctx,view,assistant){
  let state,active;
  const stop=()=>{active?.abort();active=undefined;};
  const reset=()=>{stop();state=undefined;};
  async function toggle(){
    if(state){reset();return v.window.showInformationMessage('Локальные подсказки Mango выключены');}
    const root=assistant.root(),cfg=require('./ai-profiles').config(v,assistant.profiles?.current);
    const url=await v.window.showInputBox({title:'Локальный API модели',prompt:'OpenAI-совместимый сервер на этом компьютере',value:endpoint(cfg.get('endpoint'))||'http://127.0.0.1:11434/v1',validateInput:x=>endpoint(x)?undefined:'Укажите адрес localhost, 127.0.0.1 или [::1] без параметров'});
    if(!endpoint(url))return;
    const model=(await v.window.showInputBox({title:'Имя установленной модели',value:cfg.get('localModel')?cfg.get('model'):'',placeHolder:'Например, qwen2.5-coder:7b'}))?.trim();
    if(!model||model.length>180)return;
    const choice=await v.window.showInformationMessage('Включить локальные подсказки для '+path.basename(root)+'?',{modal:true,
      detail:'При наборе фрагменты текущего файла будут отправляться на '+endpoint(url)+'. Ключи провайдера не передаются. Режим действует до закрытия окна, смены проекта или выключения.'},'Включить');
    if(choice!=='Включить'||assistant.root()!==root)return;
    const core=assistant.core();
    state={root,client:new core.OpenAIProvider({endpoint:endpoint(url),model,local:true,inputUsdPerMillion:0,outputUsdPerMillion:0,timeoutMs:8000,maxOutputTokens:128})};
    v.window.showInformationMessage('Mango · Подсказки включены. Tab принимает подсказку, Esc скрывает.');
  }
  async function provide(doc,position,context,token){
    const session=state;
    if(!session||!v.workspace.isTrusted||doc.uri.scheme!=='file'||token.isCancellationRequested||context.selectedCompletionInfo)return;
    stop();
    const controller=new AbortController(),{signal}=controller;
    active=controller;
    const hook=token.onCancellationRequested(()=>controller.abort());
    const version=doc.version;
    const valid=()=>{
      try{return !signal.aborted&&state===session&&doc.version===version&&v.workspace.isTrusted&&session.root===assistant.root();}
      catch{return false;}
    };
    try{
      await wait(450,undefined,{signal});
      if(!valid())return;
      const relative=path.relative(session.root,doc.uri.fsPath).split(path.sep).join('/');
      const file=await assistant.workbench.workspace().read(relative);
      if(!valid()||file.text!==doc.getText())return;
      const offset=doc.offsetAt(position),before=file.text.slice(Math.max(0,offset-1800),offset),after=file.text.slice(offset,offset+500);
      if(!before.trim()||assistant.clean(before+after)!==before+after||assistant.core().redact(before+after,[assistant.key])!==before+after)return;
      const messages=[{role:'system',content:'Complete the code at the cursor. Return only the missing text. Do not repeat the input. No explanations or Markdown.'},
        {role:'user',content:JSON.stringify({language:doc.languageId,before,after})}];
      const result=await session.client.complete(messages,[],{signal});
      if(!valid()||result.toolCalls.length)return;
      const text=completionText(result.text,after,before);
      if(text&&assistant.clean(text)===text&&assistant.core().redact(text,[assistant.key])===text)
        return [new v.InlineCompletionItem(text,new v.Range(position,position))];
    }catch(e){
      if(signal.aborted||!valid()||!session.client)return;
      if(!session.warned&&/model|stream|http|timed out/i.test(e.message)){
        session.warned=true;v.window.showWarningMessage('Локальная модель не ответила. Проверьте адрес, имя и поддержку потоковых ответов.');
      }
    }finally{hook.dispose();if(active===controller)active=undefined;}
  }
  ctx.subscriptions.push(v.languages.registerInlineCompletionItemProvider({scheme:'file'},{provideInlineCompletionItems:provide}),
    v.workspace.onDidChangeWorkspaceFolders(reset),v.window.onDidChangeActiveTextEditor(stop),{dispose:reset});
  return {autocomplete:toggle};
}
module.exports={register,completionText,endpoint};

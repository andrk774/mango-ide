'use strict';
const path=require('node:path');

async function review({sdk,root,prompt,key,model,endpoint,signal,onText=()=>{}}){
  if(!root||!path.isAbsolute(root)||!key||!model||!prompt?.trim())throw Error('Настройте модель и ключ, откройте проект и введите задачу');
  const url=new URL(endpoint);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Требуется доверенный HTTPS API');
  const client=new sdk.Codex({apiKey:key,baseUrl:endpoint});
  const thread=client.startThread({workingDirectory:root,sandboxMode:'read-only',approvalPolicy:'never',
    networkAccessEnabled:false,webSearchMode:'disabled',model});
  const boundedSignal=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(180000)]);
  const {events}=await thread.runStreamed('Проверь код и опиши найденные проблемы на русском. Не изменяй файлы.\n'+prompt,{signal:boundedSignal});
  let answer='';
  for await(const event of events){
    if(event.type==='item.completed'&&event.item.type==='agent_message'){answer=event.item.text;onText(answer);}
    if(event.type==='turn.failed')throw Error('Codex не завершил проверку. Проверьте модель, доступ и лимиты.');
    if(event.type==='error')throw Error('Ошибка подключения Codex.');
  }
  if(!answer.trim())throw Error('Codex вернул пустой ответ');
  return answer;
}

function register(vscode,context,controller){
  let running=null;
  context.subscriptions.push(vscode.commands.registerCommand('mango.codexReview',async(initial)=>{
    if(running||controller.running||controller.aiRunning||controller.profiles?.busy){vscode.window.showInformationMessage('Сначала завершите текущую задачу');return;}
    running=controller.aiRunning=new AbortController();
    try{
      const root=controller.root();await controller.keyLoadPromise;
      const profiles=controller.profiles,link=profiles?.data.codex;
      const eligible=p=>!p.localModel&&p.providerKind!=='anthropic'&&p.endpoint==='https://api.openai.com/v1';
      const selected=profiles?.find(link?.id);
      if(!selected||!eligible(selected))throw Error('В Центре ИИ выберите отдельный профиль OpenAI для Codex');
      const key=await profiles.key(selected);
      const model=link.model;
      if(!model?.trim())throw Error('Укажите модель Codex в Центре ИИ');
      const prompt=await vscode.window.showInputBox({title:'Проверка кода через Codex',value:typeof initial==='string'?initial.slice(0,5000):'',
        prompt:'Codex прочитает файлы открытого проекта. Запрос оплачивается по тарифу API; бюджет основного помощника сюда не входит.',
        placeHolder:'Например: проверь обработку ошибок в API',ignoreFocusOut:true});
      if(!prompt?.trim())return;
      if(running.signal.aborted||controller.root()!==root)return;
      const answer=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,
        title:'Codex проверяет код',cancellable:true},async(_progress,cancel)=>{
        const listener=cancel.onCancellationRequested(()=>running?.abort());
        try{return await review({sdk:await import('@openai/codex-sdk'),root,prompt:controller.clean(prompt),
          key,model,endpoint:selected.endpoint,signal:running.signal});}
        finally{listener.dispose();}
      });
      const document=await vscode.workspace.openTextDocument({language:'markdown',content:controller.clean(answer)});
      await vscode.window.showTextDocument(document,{preview:true});
    }catch(error){vscode.window.showErrorMessage(running?.signal.aborted?'Проверка Codex остановлена':
      error.code==='ERR_MODULE_NOT_FOUND'?'Установите зависимости расширения Mango (npm ci в extensions/mango).':controller.clean(error.message));}
    finally{controller.aiRunning=running=null;}
  }),{dispose:()=>running?.abort()});
}

module.exports={review,register};

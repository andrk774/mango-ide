'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');

async function html(nonce){
  const load=name=>fs.readFile(path.join(__dirname,'media',name),'utf8');
  const [page,model,editor]=await Promise.all(['layout.html','layout-model.js','layout-editor.js'].map(load));
  return page.replaceAll('{{nonce}}',nonce).replace('{{model}}',()=>model).replace('{{editor}}',()=>editor);
}
function register(v,ctx,view,a){
  let panel;
  async function builder(){
    if(panel){panel.reveal();return;}
    const nonce=randomBytes(18).toString('hex');
    const content=await html(nonce);
    if(panel){panel.reveal();return;}
    panel=v.window.createWebviewPanel('mango.tools.builder','Mango UI · Конструктор',v.ViewColumn.Active,
      {enableScripts:true,localResourceRoots:[],retainContextWhenHidden:true});
    ctx.subscriptions.push(panel);
    panel.onDidDispose(()=>{panel=null;});
    let busy=false;
    panel.webview.onDidReceiveMessage(async m=>{
      if(busy||!v.workspace.isTrusted||m?.nonce!==nonce||typeof m.text!=='string'||!m.text.trim()||m.text.length>150000)return;
      busy=true;
      try{
        if(m.action==='export'){
          const document=await v.workspace.openTextDocument({language:'html',content:m.text});
          await v.window.showTextDocument(document,{preview:false});
        }
        if(m.action==='draft'&&m.text.length<=500){
          return await require('./mango-code').applicationDraft(v,a,m.text);
        }
        if(m.action==='project'&&m.text.length<=500){
          const root=a.root();
          const choice=await v.window.showWarningMessage('Отправить описание помощнику Mango? В режиме Review модель сможет читать доступные файлы проекта и правила. Изменения потребуют подтверждения.',{modal:true,detail:m.text},'Создать с ИИ');
          if(choice!=='Создать с ИИ'||root!==a.root())return;
          await a.workbench.ask('Создай приложение по описанию. Сначала изучи структуру проекта. Предложи новые файлы через propose_patch, добавь инструкцию запуска и тест. Сохрани текущие файлы. Не заявляй об успешном запуске без проверки. Описание пользователя:\n'+m.text,[],'fix');
        }
      }catch(e){await v.window.showErrorMessage(a.clean(e.message).slice(0,400));}
      finally{busy=false;}
    });
    panel.webview.html=content;
  }
  return {builder};
}
module.exports={register,html};

'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
function localUrl(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.hash)throw Error('Укажите адрес локального проекта: localhost, 127.0.0.1 или ::1');return u.href;}
async function capture({url,executablePath,output,width=1280,height=800,chromium}){
  url=localUrl(url);if(!executablePath)throw Error('Укажите mango.browserPath: путь к установленному Chromium');
  chromium??=require('playwright-core').chromium;
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
    await context.route('**/*',route=>{try{localUrl(route.request().url());return route.continue();}catch{return route.abort();}});
    const page=await context.newPage();await page.goto(url,{waitUntil:'networkidle',timeout:20000});
    await page.screenshot({path:output,fullPage:false,animations:'disabled'});
  }finally{await browser.close();}
}
async function open(v,context,assistant){
  const choice=await v.window.showQuickPick(['Запустить задачу веб-проекта','Открыть локальную страницу','Снять «до»','Снять «после» и сравнить'],{title:'Визуальная проверка'});if(!choice)return;
  if(choice==='Запустить задачу веб-проекта'){
    const tasks=await v.tasks.fetchTasks();const selected=await v.window.showQuickPick(tasks.map(task=>({label:task.name,description:task.source,task})),{title:'Выберите настроенную задачу проекта'});if(!selected)return;
    if(await v.window.showWarningMessage('Запустить выбранную задачу проекта на компьютере: '+selected.label+'?',{modal:true},'Запустить')==='Запустить')return v.tasks.executeTask(selected.task);return;
  }
  const root=assistant.root(),id=crypto.createHash('sha256').update(root).digest('hex'),directory=path.join(context.globalStorageUri.fsPath,'visual',id);
  await fs.mkdir(directory,{recursive:true,mode:0o700});const meta=path.join(directory,'capture.json');let previous;try{previous=JSON.parse(await fs.readFile(meta,'utf8'));}catch{}
  const url=await v.window.showInputBox({title:'Адрес локального веб-проекта',value:previous?.url||'http://127.0.0.1:3000',validateInput:x=>{try{localUrl(x);return null;}catch(e){return e.message;}}});if(!url)return;
  if(choice==='Открыть локальную страницу')return v.env.openExternal(v.Uri.parse(localUrl(url)));
  const before=choice==='Снять «до»';
  if(!before&&(!previous||previous.url!==localUrl(url)))throw Error('Сначала снимите «до» для того же адреса');
  const config=v.workspace.getConfiguration('mango');let browserPath=config.get('browserPath','');if(!browserPath){const chosen=await v.window.showOpenDialog({canSelectMany:false,title:'Выберите установленный Chromium / Chrome'});if(!chosen?.[0])return;browserPath=chosen[0].fsPath;await config.update('browserPath',browserPath,v.ConfigurationTarget.Global);}
  const output=path.join(directory,before?'before.png':'after.png'),temp=output+'.tmp.png';
  await capture({url,executablePath:browserPath,output:temp});await fs.rename(temp,output);
  if(before){await fs.writeFile(meta,JSON.stringify({url:localUrl(url),width:1280,height:800,time:new Date().toISOString()}),{mode:0o600});await v.window.showInformationMessage('Снимок «до» сохранён: 1280 × 800. Используется чистая браузерная сессия.');return;}
  const panel=v.window.createWebviewPanel('mango.visual','Mango · до / после',v.ViewColumn.One,{localResourceRoots:[v.Uri.file(directory)]});
  const image=name=>panel.webview.asWebviewUri(v.Uri.file(path.join(directory,name))).toString();
  panel.webview.html=`<!doctype html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${panel.webview.cspSource};"></head><body><h1>До / после</h1><p>Одинаковый адрес и размер окна; чистая браузерная сессия. Сравнение визуальное, автоматическая приёмка не выполнялась.</p><h2>До</h2><img alt="Страница до изменений" width="640" src="${image('before.png')}"><h2>После</h2><img alt="Страница после изменений" width="640" src="${image('after.png')}"></body></html>`;
}
module.exports={localUrl,capture,open};

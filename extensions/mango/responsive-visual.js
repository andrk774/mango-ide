'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const profiles=[{label:'Телефон, планшет, компьютер',sizes:[[390,844],[768,1024],[1440,900]]},{label:'1280 × 800',sizes:[[1280,800]]}];
async function batch(capture,{directory,url,executablePath,sizes}){
 const id=crypto.randomUUID(),folder=path.join(directory,id);await fs.mkdir(folder,{recursive:true,mode:0o700});const captures=[];
 for(const [width,height] of sizes){const file=id+'/'+width+'x'+height+'.png',result=await capture({url,executablePath,width,height,output:path.join(directory,file)});captures.push({...result,file});}
 return {version:2,url,sizes,captures,time:new Date().toISOString()};
}
async function open(v,context,assistant,{capture,localUrl}){
 const choice=await v.window.showQuickPick(['Запустить задачу веб-проекта','Открыть локальную страницу','Снять «до»','Снять «после» и сравнить'],{title:'Визуальная проверка и переполнение интерфейса'});if(!choice)return;
 if(choice==='Запустить задачу веб-проекта'){const tasks=await v.tasks.fetchTasks(),selected=await v.window.showQuickPick(tasks.map(task=>({label:task.name,description:task.source,task})),{title:'Задача веб-проекта'});if(selected&&await v.window.showWarningMessage('Запустить задачу на компьютере: '+selected.label+'?',{modal:true},'Запустить')==='Запустить')return v.tasks.executeTask(selected.task);return;}
 const root=assistant.root(),directory=path.join(context.globalStorageUri.fsPath,'visual',crypto.createHash('sha256').update(root).digest('hex'));await fs.mkdir(directory,{recursive:true,mode:0o700});const meta=path.join(directory,'capture.json');let before;try{before=JSON.parse(await fs.readFile(meta,'utf8'));}catch{}
 const address=await v.window.showInputBox({title:'Адрес и маршрут локального проекта',value:before?.url||'http://127.0.0.1:3000',validateInput:x=>{try{localUrl(x);return null;}catch(e){return e.message;}}});if(!address)return;const url=localUrl(address);
 if(choice==='Открыть локальную страницу')return v.env.openExternal(v.Uri.parse(url));
 const baseline=choice==='Снять «до»';let sizes;
 if(baseline){const profile=await v.window.showQuickPick(profiles,{title:'Размеры экранов'});if(!profile)return;sizes=profile.sizes;}
 else{if(before?.version!==2||before.url!==url||!Array.isArray(before.sizes)||before.sizes.length>3||before.sizes.some(s=>!Array.isArray(s)||s.length!==2||s.some(n=>!Number.isInteger(n)||n<200||n>2000)))throw Error('Сначала снимите «до» для этого маршрута');sizes=before.sizes;}
 let executablePath=v.workspace.getConfiguration('mango').get('browserPath','');if(!executablePath){const selected=await v.window.showOpenDialog({canSelectMany:false,title:'Chromium / Chrome'});if(!selected?.[0])return;executablePath=selected[0].fsPath;await v.workspace.getConfiguration('mango').update('browserPath',executablePath,v.ConfigurationTarget.Global);}
 const after=await batch(capture,{directory,url,executablePath,sizes});
 if(baseline){const temp=meta+'.tmp';await fs.writeFile(temp,JSON.stringify(after),{mode:0o600});await fs.rename(temp,meta);await v.window.showInformationMessage('Снимки «до» сохранены: '+sizes.map(s=>s.join(' × ')).join(', ')+'. Замечаний переполнения: '+after.captures.reduce((n,c)=>n+c.issues.length,0));return;}
 if(!Array.isArray(before.captures)||before.captures.length!==after.captures.length)throw Error('Неполный исходный набор снимков');
 const panel=v.window.createWebviewPanel('mango.visual','Mango · до / после',v.ViewColumn.One,{localResourceRoots:[v.Uri.file(directory)]}),nonce=crypto.randomBytes(16).toString('hex');
 const image=file=>{if(!/^[a-f0-9-]{36}\/\d+x\d+\.png$/.test(file))throw Error('Некорректный путь снимка');return panel.webview.asWebviewUri(v.Uri.file(path.join(directory,file))).toString();};
 const sections=after.captures.map((item,i)=>{const old=before.captures[i];if(old.width!==item.width||old.height!==item.height)throw Error('Размеры исходного снимка отличаются');return `<section><h2>${item.width} × ${item.height}</h2><p>${old.sha256===item.sha256?'Снимки совпадают':'Снимки отличаются — просмотрите изменения'}</p><div class="pair"><figure><figcaption>До</figcaption><img alt="До изменений" src="${image(old.file)}"></figure><figure><figcaption>После</figcaption><img alt="После изменений" src="${image(item.file)}"></figure></div><details><summary>Переполнение и обрезанный текст: ${item.issues.length}</summary><pre>${escape(JSON.stringify(item.issues,null,2))}</pre></details></section>`;}).join('');
 panel.webview.html=`<!doctype html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${panel.webview.cspSource}; style-src 'nonce-${nonce}';"><style nonce="${nonce}">body{font:14px system-ui;padding:20px;background:#191c20;color:#eee}section{margin-bottom:32px}.pair{display:flex;gap:16px}figure{margin:0;flex:1;min-width:0}img{width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}figcaption{padding:12px 0}@media(max-width:650px){.pair{display:block}}</style></head><body><h1>Изменения интерфейса</h1><p>Одинаковые маршрут и размеры. Чистая браузерная сессия. Замечания переполнения требуют просмотра; это не автоматическое подтверждение качества.</p>${sections}</body></html>`;
 await fs.writeFile(path.join(directory,'comparison-'+crypto.randomUUID()+'.json'),JSON.stringify({before,after}),{mode:0o600});
}
module.exports={batch,open};

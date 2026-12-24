'use strict';
const crypto=require('node:crypto');
const {MangoCodeClient,baseUrl,scenarios,taskData}=require('./mango-code');
const {permit}=require('./integrations');
const git=require('./project-git');
async function connection(v,assistant,callback,server){
 const cfg=v.workspace.getConfiguration('mango'),address=await v.window.showInputBox({title:'Сервер Mango Code',value:server||cfg.get('mangoCodeUrl','http://127.0.0.1:8088'),validateInput:x=>{try{if(server&&baseUrl(x)!==server)return 'Повтор должен использовать исходный сервер';baseUrl(x);return null;}catch(e){return e.message;}}});if(!address)return;
 if(server&&baseUrl(address)!==server)throw Error('Повтор должен использовать исходный сервер');
 const token=await v.window.showInputBox({title:'Токен Gitea для этой операции',password:true,ignoreFocusOut:true});if(!token)return;
 const client=new MangoCodeClient(address);try{await client.login(token);return await callback(client);}finally{try{await client.close();}catch{await v.window.showWarningMessage('Выход из Mango Code не подтверждён; проверьте сессию на сервере.');}}
}
async function workshopPlans(root){
 const fs=require('node:fs/promises'),path=require('node:path');
 const folder=path.join(root,'.mango35'),file=path.join(folder,'state.json');
 try{
  const meta=await fs.lstat(file);
  if(!meta.isFile()||meta.nlink!==1||meta.size>8*1024**2||(await fs.lstat(folder)).isSymbolicLink())return [];
  const data=JSON.parse(await fs.readFile(file,'utf8'));if(data.format!==35)return [];
  return Object.values(data.tasks).filter(t=>/^[a-f0-9]{24}$/.test(t.id)&&t.files.length&&t.files.length<=24&&t.status!=='verified'&&
   t.files.every(f=>typeof f==='string'&&f.split('/').every(p=>p&&!p.startsWith('.')&&!/[\\:\0-\x1f]/.test(p))))
   .map(t=>({label:'Mango 35 · '+t.title.slice(0,100),description:t.id,fromWorkshop:true,plan:{
     title:'['+t.id+'] '+t.title.slice(0,220),files:t.files,steps:t.plan.split('\n').filter(Boolean).slice(0,20),
     criteria:t.criteria?[{type:'manual',id:t.id,text:t.criteria}]:[]}}));
 }catch{return []}
}
async function draft(v,w,assistant,{docs=false}={}){
 const root=assistant.root(),identity=await git.identity(root),state=await w.store().read();
 const selectedPlan=docs?null:await v.window.showQuickPick([{label:'Новая задача',plan:null},...await workshopPlans(root),...state.plans.filter(p=>!p.completed).map(plan=>({label:plan.title,plan}))],{title:'Контекст передаваемой задачи'});if(!docs&&!selectedPlan)return;
 const plan=selectedPlan?.plan,files=plan?.files?.length?plan.files:await w.chooseFiles(docs?'Исходники и документация для отдельного Docs PR':'Файлы задачи',24);if(!files?.length)return;
 if(selectedPlan?.fromWorkshop){
  if(plan.criteria[0]?.text.length>500)throw Error('Сократите критерий Mango Code до 500 символов.');
  const message=[plan.title,...plan.steps,...files,plan.criteria[0]?.text].filter(Boolean).join('\n');
  if(await v.window.showWarningMessage(message,{modal:true},'Использовать карточку')!=='Использовать карточку')return;
 }
 const scenario=docs?{kind:'fix',workflow:'docs'}:await v.window.showQuickPick(scenarios,{title:'Задание для Mango Code'});if(!scenario)return;
 const prompt=await v.window.showInputBox({title:docs?'Что обновить в документации':'Ожидаемый результат',value:plan?.title||'',ignoreFocusOut:true});if(!prompt?.trim())return;
 const repo=await v.window.showInputBox({title:'Репозиторий Mango Code: владелец/проект',value:identity.repo});if(!repo)return;
 const run=selectedPlan?.fromWorkshop||scenario.kind==='ci'?'Локально':await v.window.showQuickPick(['Локально','По тарифу провайдера'],{title:'Модель на сервере Mango Code · локальная задача не уйдёт платному провайдеру'});
 if(!run)return;
 const budget=run==='Локально'?0:await v.window.showInputBox({title:'Максимальный API-бюджет задачи, USD',value:String(v.workspace.getConfiguration('mango').get('taskBudget',.25)),validateInput:x=>Number.isFinite(Number(x))&&Number(x)>0&&Number(x)<=100?null:'Положительная сумма до 100 USD'});if(budget===undefined)return;
 const task={kind:scenario.kind,workflow:scenario.workflow,prompt,files:[...files],project_rules:selectedPlan?.fromWorkshop||scenario.kind==='ci'?[]:state.projectRules||[],budget:Number(budget),acceptance:plan?.criteria||[]};
 if(docs){const destination=await v.window.showInputBox({title:'Файл документации для PR',value:'docs/API.md'});if(!destination)return;assistant.core().safeRelative(destination);if(!/\.(md|rst|txt)$/i.test(destination))throw Error('Выберите текстовый файл документации');const existing=await w.workspace().list();if(existing.includes(destination)){if(!task.files.includes(destination))task.files.push(destination);}else task.new_files=[destination];}
 if(task.kind==='ci'||task.kind==='fix'){
  const command=await v.window.showInputBox({title:'Команда Docker-проверки: JSON-массив; пусто — без проверки для fix',value:task.kind==='ci'?'["python","-m","pytest"]':''});if(command===undefined)return;
  if(command.trim()){task.ci_command=JSON.parse(command);if(!Array.isArray(task.ci_command)||!task.ci_command.length||task.ci_command.some(x=>typeof x!=='string'||!x))throw Error('Нужен массив аргументов');task.ci_runtime=await v.window.showQuickPick(['python','node','go'],{title:'Среда проверки'});if(!task.ci_runtime)return;}else if(task.kind==='ci')throw Error('Для CI нужна команда проверки');
 }
 taskData({...task,repo,branch:identity.branch});
 const context=await git.committedContext(root,w.workspace(),[...task.files,...task.project_rules],identity.source_sha);
 if((await git.identity(root)).source_sha!==identity.source_sha)throw Error('Commit изменился во время подготовки');
 const conversation=selectedPlan?.fromWorkshop?[]:(assistant.messages||[]).slice(-6).map(m=>({role:m.role,text:assistant.core().redact(m.text,[assistant.key])}));
 return require('./workflow-suite').tools().handoff({project:{...identity,repo},task,files:context,conversation,plan});
}
async function receive(v,w,assistant,client){
 const tasks=await client.request('GET','/api/tasks'),selected=await v.window.showQuickPick(tasks.map(task=>({label:task.kind+' · '+task.repo,description:task.state,id:task.id})),{title:'Получить результат из облака'});if(!selected)return;if(!/^[a-f0-9-]{36}$/i.test(selected.id))throw Error('Некорректная задача');
 const result=await client.request('GET','/api/tasks/'+selected.id+'/handoff');
 if(result?.format!=='mango-result/v1')throw Error('Сервер не поддерживает передачу результата');
 const current=await git.identity(assistant.root());
 const same=current.repo===result.project?.repo&&current.source_sha===(result.result_sha||result.project?.source_sha);
 const text=assistant.core().redact(JSON.stringify(result,null,2),[assistant.key]);
 await w.store().update(s=>s.history.push({id:crypto.randomUUID(),title:'Облако: '+result.title,time:new Date().toISOString(),status:'historical',remoteTaskId:selected.id,messages:[{role:'assistant',text:text.slice(0,20000)}],outcome:{status:'completed',historical:true},sourceSha:result.project?.source_sha,resultSha:result.result_sha}));
 await v.window.showTextDocument(await v.workspace.openTextDocument({language:'json',content:text}));
 await v.window.showInformationMessage(same?'Контекст сохранён в истории. Облачные проверки остаются историческими до локальной проверки.':'Контекст сохранён. Локальный commit отличается: сначала откройте нужную ветку/PR; изменения автоматически не применялись.');
}
async function open(v,w,assistant,options={}){
 const mode=options.docs?'Передать задачу':await v.window.showQuickPick(['Передать задачу','Повторить неподтверждённую передачу','Сохранить пакет передачи','Получить результат'],{title:'Работа между IDE и Mango Code'});if(!mode)return;
 if(mode==='Получить результат'){await permit(v,w.store(),'gitea','read_tasks');return connection(v,assistant,client=>receive(v,w,assistant,client));}
 let value;
 if(mode==='Повторить неподтверждённую передачу'){
  const pending=(await w.store().read()).handoffOutbox||[];
  const chosen=await v.window.showQuickPick(pending.map(envelope=>({label:envelope.task.prompt.slice(0,100),description:envelope.request_id,envelope})),{title:'Повтор использует прежний ID и бюджет'});if(!chosen)return;value=chosen.envelope;
 }else value=await draft(v,w,assistant,options);if(!value)return;
 if(mode==='Сохранить пакет передачи'){const file=await v.window.showSaveDialog({filters:{'Mango task':['json']},saveLabel:'Сохранить контекст'});if(file)await v.workspace.fs.writeFile(file,Buffer.from(JSON.stringify(value,null,2)));return;}
 await permit(v,w.store(),'gitea','create_task');
 if(await v.window.showWarningMessage(`${value.task.kind}: ${value.project.repo}\nCommit: ${value.project.source_sha}\n${value.task.budget===0?"Без оплаты API":"Бюджет USD "+value.task.budget}. ${value.conversation?.length?'Включена история переписки.':'Без истории переписки.'} ${value.task.kind==='fix'?'Будет создан отдельный PR.':''}`,{modal:true},'Передать задачу')!=='Передать задачу')return;
 const server=(await w.store().read()).handoffServers?.[value.request_id];
 return connection(v,assistant,client=>send(w,client,value,v),server);
}
async function send(w,client,value,v){
 const server=baseUrl(client.url);
 await w.store().update(s=>{s.handoffOutbox??=[];s.handoffServers??={};const existing=s.handoffOutbox.find(p=>p.request_id===value.request_id);if(existing&&JSON.stringify(existing)!==JSON.stringify(value))throw Error('Содержимое неподтверждённой передачи изменилось');if(s.handoffServers[value.request_id]&&s.handoffServers[value.request_id]!==server)throw Error('Повтор должен использовать исходный сервер');if(!existing){if(s.handoffOutbox.length>=20)throw Error('Сначала завершите неподтверждённые передачи');s.handoffOutbox.push(value);}s.handoffServers[value.request_id]=server;});
 const created=await client.request('POST','/api/handoffs',value);
 if(!created||created.id!==value.request_id||created.repo!==value.project.repo||created.branch!==value.project.branch||created.source_sha!==value.project.source_sha||!['queued','running','succeeded','failed','cancelled','timed_out'].includes(created.state))throw Error('Mango Code не подтвердил исходную задачу. Пакет сохранён для повтора на том же сервере.');
 await w.store().update(s=>{s.handoffOutbox=s.handoffOutbox.filter(p=>p.request_id!==value.request_id);delete s.handoffServers[value.request_id];if(!s.history.some(h=>h.handoffId===value.request_id))s.history.push({id:crypto.randomUUID(),title:'Передано: '+value.task.prompt.slice(0,100),time:new Date().toISOString(),status:created.state,remoteTaskId:created.id,handoffId:value.request_id,messages:[{role:'assistant',text:'Mango Code: '+created.id+' · '+value.project.source_sha}],outcome:null});});
 await v.window.showInformationMessage('Передано в Mango Code: '+created.id);return created;
}
module.exports={workshopPlans,draft,connection,receive,open,send};

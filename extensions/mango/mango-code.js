'use strict';
const crypto=require('node:crypto');
function baseUrl(value){const u=new URL(value);if(u.username||u.password||u.search||u.hash||!['https:','http:'].includes(u.protocol)||u.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('Mango Code: HTTPS либо локальный HTTP');return u.href.replace(/\/$/,'');}
class MangoCodeClient {
  constructor(url,{fetch:transport=globalThis.fetch}={}){this.url=baseUrl(url);this.fetch=transport;this.cookie='';}
  async request(method,route,body){
    if(!/^\/api\/[A-Za-z0-9_/-]+$/.test(route))throw Error('Invalid API route');
    let response;try{response=await this.fetch(this.url+route,{method,redirect:'error',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json','X-Mango-Request':'1',...(this.cookie?{Cookie:this.cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}catch{throw Error('Mango Code: соединение не подтверждено. Для операции записи проверьте список задач перед повтором.');}
    if(!response.ok)throw Error('Mango Code: HTTP '+response.status);
    const cookies=response.headers.getSetCookie?.()||[response.headers.get('set-cookie')||''];
    for(const c of cookies){const match=c.match(/(?:^|,\s*)(mango_session=[A-Za-z0-9_-]+)(?:;|$)/);if(match)this.cookie=match[1];}
    const reader=response.body?.getReader();let size=0,text='';const decoder=new TextDecoder();
    if(reader){try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024)throw Error('Mango Code: ответ превышает 1 МиБ');text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>{});}}
    return text?JSON.parse(text+decoder.decode()):null;
  }
  async login(token){if(typeof token!=='string'||token.length<20||token.length>512)throw Error('Введите персональный токен Gitea');await this.request('POST','/api/session',{token});if(!this.cookie)throw Error('Mango Code не выдал сессию');}
  async close(){try{if(this.cookie)await this.request('DELETE','/api/session');}finally{this.cookie='';}}
}
function taskData(value){
  if(!value||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repo)||typeof value.branch!=='string'||!value.branch||!['ci','question','review','explain','fix'].includes(value.kind)||!Array.isArray(value.files)||!value.files.length||value.files.length>24||typeof value.budget!=='number'||!Number.isFinite(value.budget)||value.budget<=0||value.budget>100)throw Error('Задача: repo, branch, kind, files и budget обязательны');
  if(JSON.stringify(value).length>16000)throw Error('Задача слишком большая');
  const workflow=value.workflow||'general';
  if(!['general','plan','docs','tests'].includes(workflow)||workflow==='plan'&&value.kind!=='question'||['docs','tests'].includes(workflow)&&!['question','fix'].includes(value.kind))throw Error('Несовместимые тип задачи и сценарий');
  if(value.project_rules!==undefined&&(!Array.isArray(value.project_rules)||value.project_rules.length>4||value.project_rules.some(p=>typeof p!=='string')||new Set(value.project_rules).size!==value.project_rules.length||value.kind==='ci'&&value.project_rules.length))throw Error('Некорректный список файлов правил');
  if(value.acceptance!==undefined){
    if(!Array.isArray(value.acceptance)||value.acceptance.length>20||value.acceptance.some(c=>!c||typeof c.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(c.id)||!['manual','check'].includes(c.type)||typeof c.text!=='string'||!c.text.trim()||c.text.length>500)||new Set(value.acceptance.map(c=>c.id)).size!==value.acceptance.length)throw Error('Некорректные критерии готовности');
    if(value.acceptance.some(c=>c.type==='check')&&(!['ci','fix'].includes(value.kind)||!Array.isArray(value.ci_command)||!value.ci_command.length))throw Error('Критерий проверки требует сценарий CI/исправление и команду проверки. Измените критерии плана или сценарий.');
  }
  return value;
}
const scenarios=[{label:'План без изменений',kind:'question',workflow:'plan'},{label:'Документация и API',kind:'question',workflow:'docs'},{label:'Предложения регрессионных тестов',kind:'question',workflow:'tests'},{label:'Исправление с отдельным PR',kind:'fix',workflow:'general'},{label:'Проверка CI',kind:'ci',workflow:'general'}];
function taskDraft(scenario,rules=[]){return {repo:'owner/project',branch:'main',kind:scenario.kind,workflow:scenario.workflow,files:['package.json'],project_rules:scenario.kind==='ci'?[]:rules,budget:0.1,...(['ci','fix'].includes(scenario.kind)?{ci_runtime:'node',ci_command:['npm','test']}:{}),prompt:''};}
// Create only an editable task document. Sending it uses the existing separate
// authenticated workflow, which asks the owner to confirm the PR and budget.
async function applicationDraft(v,a,brief,git=require('./project-git')){
  const root=a.root(),w=a.workbench,identity=await git.identity(root);
  const repo=await v.window.showInputBox({title:'Репозиторий Mango Code для черновика',value:identity.repo});
  if(!repo)return;
  const files=await w.chooseFiles('Выберите опубликованные файлы для доступа Mango Code. Задача fix разрешает их правку.',12);
  if(!files?.length)return;
  const target=await v.window.showInputBox({title:'Новый файл приложения HTML',value:'mango-app.html'});
  if(!target)return;
  a.core().safeRelative(target);
  if(!/\.html$/i.test(target)||/^\.(github|gitea)\//i.test(target))throw Error('Выберите новый HTML-файл приложения');
  if(root!==a.root())throw Error('Проект изменился');
  const ws=w.workspace();
  if((await ws.list()).includes(target))throw Error('Файл уже существует');
  await git.committedContext(root,ws,files,identity.source_sha);
  if(root!==a.root()||(await git.identity(root)).source_sha!==identity.source_sha)throw Error('Проект изменился');
  const prompt='Создай автономное приложение в новом файле '+target+'. Сохрани существующие файлы. Описание пользователя\n'+a.core().redact(a.clean(brief));
  const value=taskData({repo,branch:identity.branch,kind:'fix',workflow:'general',files,new_files:[target],context_scope:'selected',
    expected_source_sha:identity.source_sha,request_id:crypto.randomUUID(),budget:v.workspace.getConfiguration('mango').get('taskBudget',.25),
    prompt,acceptance:[{id:'app',type:'manual',text:'Открыть HTML и проверить действия из описания приложения'}]});
  return w.draft(JSON.stringify(value,null,2),'json');
}
async function open(v,context,assistant,store){
  const config=v.workspace.getConfiguration('mango');
  const action=await v.window.showQuickPick(['Задачи и результаты','Новая задача CI / AI','Создать JSON задачи','Открыть или клонировать проект'],{title:'Mango Code'});if(!action)return;
  if(action==='Создать JSON задачи'){
    const scenario=await v.window.showQuickPick(scenarios,{title:'Сценарий Mango Code'});if(!scenario)return;
    return v.window.showTextDocument(await v.workspace.openTextDocument({language:'json',content:JSON.stringify(taskDraft(scenario,(await store.read()).projectRules||[]),null,2)}));
  }
  let draft;
  if(action==='Новая задача CI / AI'){
    const doc=v.window.activeTextEditor?.document;if(!doc)throw Error('Откройте JSON задачи в редакторе');draft=taskData(JSON.parse(doc.getText()));
  }
  await require('./integrations').permit(v,store,'gitea',action==='Новая задача CI / AI'?'create_task':'read_tasks');
  const address=await v.window.showInputBox({title:'Сервер Mango Code',value:config.get('mangoCodeUrl','http://127.0.0.1:8088'),validateInput:x=>{try{baseUrl(x);return null;}catch(e){return e.message;}}});if(!address)return;
  const token=await v.window.showInputBox({title:'Персональный токен Gitea — только на эту операцию',password:true,ignoreFocusOut:true});if(!token)return;
  const client=new MangoCodeClient(address);let logoutError;
  try{
    await client.login(token);await config.update('mangoCodeUrl',baseUrl(address),v.ConfigurationTarget.Global);
    if(action==='Новая задача CI / AI'){
      const confirm=await v.window.showWarningMessage(`${draft.kind}: ${draft.repo} · ${draft.branch}\nБюджет: $${draft.budget}. Используются опубликованные исходники ветки; несохранённые локальные правки не отправляются. Fix/review могут опубликовать PR или комментарий.`,{modal:true},'Создать задачу');if(confirm!=='Создать задачу')return;
      const result=await client.request('POST','/api/tasks',draft);
      await store.update(s=>s.history.push({id:crypto.randomUUID(),title:'Mango Code: '+draft.kind+' '+draft.repo,time:new Date().toISOString(),status:result.state||result.status||'queued',messages:[{role:'assistant',text:JSON.stringify(result,null,2).split(token).join('[REDACTED]')}],outcome:null,remoteTaskId:result.id}));
      await v.window.showInformationMessage('Задача Mango Code создана: '+result.id);return;
    }
    if(action==='Открыть или клонировать проект'){
      const repos=await client.request('GET','/api/repos');
      const selected=await v.window.showQuickPick(repos.map(repo=>({label:repo.full_name,repo})),{title:'Проект Mango Code'});if(!selected)return;
      const how=await v.window.showQuickPick(['Открыть существующую папку','Клонировать через Git'],{title:selected.label});
      if(how==='Открыть существующую папку'){const folders=await v.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,canSelectMany:false});if(folders?.[0])await v.commands.executeCommand('vscode.openFolder',folders[0],true);}
      if(how==='Клонировать через Git'){const clone=new URL(selected.repo.clone_url);if(!['http:','https:'].includes(clone.protocol)||clone.username||clone.password)throw Error('Неподдерживаемый URL клонирования');await v.commands.executeCommand('git.clone',clone.href);}
      return;
    }
    const tasks=await client.request('GET','/api/tasks');
    const selected=await v.window.showQuickPick(tasks.map(task=>({label:task.kind+' · '+task.repo,description:(task.state||task.status||'unknown')+' · '+task.id,id:task.id})),{title:'Задачи Mango Code'});if(!selected)return;
    if(!/^[0-9a-f-]{36}$/i.test(selected.id))throw Error('Некорректный ID задачи');
    const task=await client.request('GET','/api/tasks/'+selected.id);
    await store.update(s=>{const entry=s.history.find(h=>h.remoteTaskId===selected.id);if(entry){entry.status=task.state||task.status||'unknown';entry.messages=[{role:'assistant',text:assistant.clean(JSON.stringify(task,null,2).split(token).join('[REDACTED]')).slice(0,20000)}];}});
    await v.window.showTextDocument(await v.workspace.openTextDocument({language:'json',content:JSON.stringify(task,null,2).split(token).join('[REDACTED]')}));
  }finally{try{await client.close();}catch{logoutError=true;}if(logoutError)await v.window.showWarningMessage('Не удалось подтвердить выход из Mango Code. Сессия завершится по серверному сроку; при необходимости отзовите её на сервере.');}
}
module.exports={MangoCodeClient,baseUrl,taskData,taskDraft,scenarios,applicationDraft,open};

'use strict';
const fs=require('node:fs/promises'), path=require('node:path'), crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {WorkbenchStore,newPlan}=require('./workbench-store');
const {safePath}=require('./policy');
const suite=require('./workflow-suite');
const toolActions=new Set(['ai','studio','builder','projectDiff','repairBuild','palette','database','docker','kubernetes','gitBash','gitBashCommands','remote','catalog','autocomplete']);
const developerActions=new Set(['newProject','run','debug','symbols','modules','python','test','tests','coverage','configurations','problems','inspections']);
const actions=new Set(['developer','refresh','doctor','map','search','openFile','createPlan','step','resumePlan','aiPlan','history','resumeHistory','deleteHistory','docs','docsAI','docsTrack','translations','glossary','diagnose','check','review','models','code','preview','updates','openFolder','assistant','rules',...suite.actions]);
class Workbench {
  constructor(vscode,context,assistant) {this.vscode=vscode;this.context=context;this.assistant=assistant;this.report=null;this.chain=Promise.resolve();}
  tools(){try{return require('./core/project-tools.cjs');}catch{return require('../../packages/core/project-tools.cjs');}}
  store(){return new WorkbenchStore(this.context.globalStorageUri.fsPath,this.assistant.root());}
  workspace(maxFiles=4096){return new (this.assistant.core().Workspace)(this.assistant.root(),{maxFiles,buffers:()=>this.assistant.workspaceBuffers(this.assistant.root()),secrets:this.assistant.keys?.()||[this.assistant.key]});}
  async scan() {
    const root=this.assistant.root();
    if(this.indexRoot!==root){this.indexRoot=root;this.indexCache=new Map();}
    const ws=this.workspace(32768);
    ws.buffers=this.assistant.workspaceBuffers(root);
    const controller=new AbortController();
    const collect=()=>this.tools().projectMap(ws,{cache:this.indexCache,signal:controller.signal});
    const v=this.vscode;
    if(!v.window.withProgress)return collect();
    return v.window.withProgress({location:v.ProgressLocation.Notification,title:'Mango · Индексация проекта',cancellable:true},async(_,token)=>{
      const hook=token.onCancellationRequested(()=>controller.abort());
      try {
        const map=await collect();
        if(token.isCancellationRequested||this.assistant.root()!==root)throw Error('Индексация отменена');
        return map;
      } finally {hook.dispose();}
    });
  }
  async open() {
    const v=this.vscode;
    if(this.panel){this.panel.reveal();return this.refresh();}
    this.panel=v.window.createWebviewPanel('mango.workbench','Mango · рабочий процесс',v.ViewColumn.One,{enableScripts:true,localResourceRoots:[v.Uri.joinPath(this.context.extensionUri,'media')]});
    const web=this.panel.webview,nonce=crypto.randomBytes(24).toString('hex');
    const script=web.asWebviewUri(v.Uri.joinPath(this.context.extensionUri,'media','workbench.js'));
    const css=web.asWebviewUri(v.Uri.joinPath(this.context.extensionUri,'media','workbench.css'));
    this.panel.webview.html=await fs.readFile(path.join(this.context.extensionUri.fsPath,'media','workbench.html'),'utf8').then(s=>s.replaceAll('{{nonce}}',nonce).replaceAll('{{source}}',web.cspSource).replaceAll('{{script}}',String(script)).replaceAll('{{style}}',String(css)));
    this.panel.onDidDispose(()=>{this.panel=null;});
    web.onDidReceiveMessage(message=>{
      if(!message||!actions.has(message.action)||JSON.stringify(message).length>20000)return;
      this.chain=this.chain.then(async()=>{try{await this.dispatch(message);await this.refresh();}catch(e){this.panel?.webview.postMessage({type:'error',message:this.assistant.clean(e.message)});}});
    });
    await this.refresh();
  }
  async refresh(){
    let state,root,plans=[];
    try{root=this.assistant.root();state=await this.store().read();}catch{}
    if(state){let current;if(state.plans.some(p=>p.criteria?.length))try{current=await suite.snapshot(this);}catch{}plans=suite.tools().queue(state.plans).map(p=>({...p,acceptance:suite.tools().acceptance(p,current)}));}
    this.panel?.webview.postMessage({type:'state',root:root?path.basename(root):null,plans,history:(state?.history||[]).map(({id,title,status,time})=>({id,title,status,time})),report:this.report,running:this.assistant.running});
  }
  async reportText(title,text){this.report={title,text:this.assistant.clean(text)};await this.refresh();}
  async chooseFiles(title,limit=12){
    const names=await this.workspace().list();
    const choices=await this.vscode.window.showQuickPick(names.map(label=>({label})),{title,canPickMany:true,matchOnDescription:true});
    if(!choices?.length)return null;if(choices.length>limit)throw Error('Выберите не более '+limit+' файлов');return choices.map(c=>c.label);
  }
  async draft(text,language='markdown') {const doc=await this.vscode.workspace.openTextDocument({content:text,language});return this.vscode.window.showTextDocument(doc,{preview:false});}
  async ask(prompt,files=[],role='explain',readOnly=false){
    if(this.assistant.running)throw Error('Дождитесь текущей задачи или остановите её');
    await this.vscode.commands.executeCommand('mango.assistant.focus');
    return this.assistant.run(prompt,{contextPaths:files,role,mode:'review',readOnly});
  }
  async dispatch(m){
    const v=this.vscode;
    if(m.action==='refresh')return;
    if(m.action==='developer'){
      if(toolActions.has(m.id))return v.commands.executeCommand('mango.tools.'+m.id);
      if(!developerActions.has(m.id))throw Error('Неизвестная команда разработки');
      return v.commands.executeCommand('mango.dev.'+m.id);
    }
    if(m.action==='openFolder')return v.commands.executeCommand('workbench.action.files.openFolder');
    if(m.action==='doctor')return this.doctor();
    if(m.action==='models')return require('./model-settings').configure(v,this.assistant);
    if(m.action==='assistant')return require('./assistant-hub').open(v);
    if(m.action==='updates')return require('./release-manager').open(v,this.context);
    if(suite.actions.has(m.action))return suite.dispatch(this,m);
    this.assistant.root();
    if(m.action==='rules'){
      const current=(await this.store().read()).projectRules||[];
      const names=await this.workspace().list();
      const selected=await v.window.showQuickPick(names.map(label=>({label,picked:current.includes(label)})),{title:'Правила проекта: до 4 файлов; снимите выделение, чтобы очистить',canPickMany:true});
      if(!selected)return;if(selected.length>4)throw Error('Выберите не более четырёх файлов правил');
      for(const file of selected)await this.workspace().read(file.label);
      await this.store().update(s=>{s.projectRules=selected.map(x=>x.label);});
      return this.reportText('Правила проекта',selected.length?'Выбраны: '+selected.map(x=>x.label).join(', ')+'. Содержимое будет передано модели; изменения этих файлов агентом заблокированы на время задачи.':'Файлы правил не выбраны.');
    }
    if(m.action==='map'){
      const map=await this.scan();
      this.report={title:'Карта проекта',text:`Доступно файлов: ${map.totalFiles}. Проанализировано: ${map.files.length}. Без повторного разбора: ${map.reused}. Пропущено при чтении: ${map.omitted.length}. ${map.warnings.length?'Неполные связи: '+map.warnings.slice(0,5).join(', ')+'. ':''}Учитываются поддерживаемые форматы и статические импорты.`,files:map.files.map(f=>({path:f.path,line:1,detail:[...f.symbols.map(s=>s.name+':'+s.line),...f.imports.map(i=>i.specifier+(i.target?' → '+i.target:''))].slice(0,15).join(' · ')}))};return;
    }
    if(m.action==='openFile'){
      if(typeof m.path!=='string'||!Number.isInteger(m.line)||m.line<1)throw Error('Некорректная ссылка');
      const file=await this.workspace().read(m.path),doc=await v.workspace.openTextDocument(v.Uri.file(await safePath(this.assistant.root(),file.path)));
      const editor=await v.window.showTextDocument(doc);const position=new v.Position(Math.min(m.line-1,doc.lineCount-1),0);editor.selection=new v.Selection(position,position);editor.revealRange(new v.Range(position,position));return;
    }
    if(m.action==='search'){
      const ws=this.workspace(32768);ws.buffers=this.assistant.workspaceBuffers(this.assistant.root());
      const found=await ws.search(m.query,{maxFiles:16384,maxHits:1000,maxBytes:32*1024*1024});
      this.report={title:'Поиск по проекту',text:(found.truncated?'Достигнут лимит поиска. Уточните запрос.':'Совпадений: '+found.hits.length)+(found.excluded?' Пропущено файлов: '+found.excluded:''),files:found.hits.map(h=>({...h,detail:h.text}))};return;
    }
    if(m.action==='createPlan'){
      const plan=newPlan({title:m.title,steps:String(m.steps||'').split('\n').filter(s=>s.trim()),files:String(m.files||'').split('\n').filter(s=>s.trim()),checks:String(m.checks||'').split('\n').filter(s=>s.trim()),criteria:suite.tools().criteria(m.criteria||'',!!m.requireCheck),dependencies:m.dependencies||[]});
      await this.store().update(state=>{state.plans.push(plan);suite.tools().validateSchedule(state.plans);});return;
    }
    if(m.action==='step'){
      if(!['todo','doing','done'].includes(m.status)||!Number.isInteger(m.index))throw Error('Некорректный шаг');
      await this.store().update(state=>{const step=state.plans.find(p=>p.id===m.id)?.steps[m.index];if(!step)throw Error('Шаг не найден');step.status=m.status;});return;
    }
    if(m.action==='aiPlan'){
      if(typeof m.title!=='string'||!m.title.trim()||m.title.length>500)throw Error('Введите название задачи');
      const files=await this.chooseFiles('Файлы для планирования');if(!files)return;
      const result=await this.ask('Составь план задачи: '+m.title+'. Только изучи исходники, ничего не изменяй. Ответь одним JSON-объектом без Markdown: {"title":"...","steps":["..."],"files":["путь"],"checks":["..."]}. До 20 шагов. Укажи проверки, которые ещё предстоит выполнить.',files,'plan',true);
      if(result?.status!=='completed')return;
      try{const {title,steps,files,checks}=JSON.parse(result.text),plan=newPlan({title,steps,files,checks});await this.store().update(s=>s.plans.push(plan));await this.reportText('Черновик плана сохранён','Просмотрите шаги и файлы перед запуском. Ни один шаг не отмечен выполненным автоматически.');}catch{await this.reportText('Ответ доступен в помощнике','Не удалось сохранить план: проверьте формат и лимит 100 планов. Ответ сохранён в истории.');}return;
    }
    if(m.action==='resumePlan'){
      const plan=(await this.store().read()).plans.find(p=>p.id===m.id);if(!plan)throw Error('План не найден');
      if(plan.completed)throw Error('План уже завершён. Создайте новый план для новой задачи.');
      if(plan.files.length>12)throw Error('В плане больше 12 файлов. Создайте отдельный план для каждого этапа; исходный план сохранён.');
      if(suite.tools().queue((await this.store().read()).plans).find(p=>p.id===plan.id).queueState==='blocked')throw Error('Сначала завершите зависимости плана');
      const remaining=suite.tools().resumePlan(plan,await suite.snapshot(this));
      if(!remaining.steps.length)return this.reportText('Этапы уже пройдены','Проверьте критерии готовности и завершите план. Новый запрос к модели не отправлен.');
      const prompt='Задача: '+plan.title+'\n'+remaining.warning+'\nОставшиеся шаги (отметки пользователя не являются доказательствами тестов):\n'+remaining.steps.map(s=>s.status+': '+s.text).join('\n')+'\nКритерии: '+(plan.criteria||[]).map(c=>c.text).join('; ')+'\nПроверки: '+plan.checks.join('; ');
      if(prompt.length>8000)throw Error('Сократите план до 8000 символов');
      return this.ask(prompt,plan.files,'fix');
    }
    if(m.action==='resumeHistory'){
      if(this.assistant.running)throw Error('Сначала остановите текущую задачу');
      const item=(await this.store().read()).history.find(h=>h.id===m.id);if(!item)throw Error('Сеанс не найден');
      this.assistant.messages=item.messages;this.assistant.lastOutcome=item.outcome?{...item.outcome,historical:true}:null;this.assistant.progress=null;this.assistant.contextNames=[];this.assistant.mode='review';this.assistant.proposals.clear();this.assistant.lastOperation=null;this.assistant.state='История открыта. Для продолжения отправьте новую задачу.';this.assistant.publish();return v.commands.executeCommand('mango.assistant.focus');
    }
    if(m.action==='deleteHistory'){
      if(await v.window.showWarningMessage('Удалить сохранённые сеансы этого проекта? Учёт расходов сохраняется.',{modal:true},'Удалить')==='Удалить')await this.store().update(s=>{s.history=[];});return;
    }
    if(m.action==='history')return this.reportText('История','Выберите сеанс ниже. Возобновление открывает переписку, но не повторяет запросы, проверки или применение изменений.');
    if(['docs','docsTrack'].includes(m.action)){
      const map=await this.scan();
      if(m.action==='docsTrack'){await this.store().update(s=>{s.docs=Object.fromEntries(map.files.map(f=>[f.path,f.hash]));s.docsContract=suite.tools().docsDrift(null,map).current;});return this.reportText('Снимок для документации сохранён','Следующая проверка покажет изменившиеся исходники и API. Это отметка исходной версии, а не подтверждение полноты документации.');}
      const state=await this.store().read(),stale=this.tools().staleness(state.docs,map);
      await this.reportText('Актуальность документации',JSON.stringify(stale,null,2));
      const kind=await v.window.showQuickPick([{label:'API',value:'api'},{label:'Обзор проекта',value:'readme'}],{title:'Создать черновик по текущим исходникам'});
      if(kind)await this.draft(this.tools().documentation(map,kind.value));return;
    }
    if(m.action==='docsAI'){
      const files=await this.chooseFiles('Docs AI: выберите исходники и существующую документацию');if(!files)return;
      return this.ask('Обнови документацию по выбранным исходникам: назначение, API, параметры, ошибки, авторизация и примеры. Ссылайся на фактические файлы и строки. Не выдумывай контракты: неизвестное пометь как требующее проверки. Сначала объясни изменения, затем предложи diff существующей документации или новый README. Не изменяй код программы.',files,'explain');
    }
    if(m.action==='glossary'){
      const raw=await v.window.showInputBox({title:'Словарь переводов: JSON, например {"Settings":"Настройки"}',value:JSON.stringify((await this.store().read()).glossary),ignoreFocusOut:true});if(raw===undefined)return;
      const glossary=JSON.parse(raw);if(!glossary||Array.isArray(glossary)||typeof glossary!=='object'||Object.entries(glossary).some(([k,val])=>!k||typeof val!=='string'||!val))throw Error('Словарь должен содержать пары непустых строк');
      await this.store().update(s=>{s.glossary=glossary;});return;
    }
    if(m.action==='translations'){
      const files=(await this.workspace().list()).filter(p=>p.endsWith('.json'));
      const base=await v.window.showQuickPick(files,{title:'Исходный JSON-каталог переводов'});if(!base)return;
      const target=await v.window.showQuickPick(files.filter(f=>f!==base),{title:'Переводимый JSON-каталог'});if(!target)return;
      const result=this.tools().compareTranslations(JSON.parse((await this.workspace().read(base)).text),JSON.parse((await this.workspace().read(target)).text),(await this.store().read()).glossary);
      result.issues.push(...suite.tools().translationSizing(JSON.parse((await this.workspace().read(base)).text),JSON.parse((await this.workspace().read(target)).text)));
      await this.reportText('Проверка переводов',JSON.stringify({base,target,...result},null,2));
      if(result.issues.length&&await v.window.showInformationMessage('Найдено замечаний: '+result.issues.length+'. Подготовить предложения ИИ?','Предложить перевод')==='Предложить перевод')return this.ask('Предложи исправление переводов. Сохрани ключи и параметры. Замечания:\n'+JSON.stringify(result).slice(0,6500),[base,target],'explain');return;
    }
    if(m.action==='diagnose')return this.diagnose();
    if(m.action==='check')return this.check();
    if(m.action==='review'){
      const choices=[...this.assistant.proposals.entries()].filter(([,p])=>!p.applied).map(([id,p])=>({label:p.summary,id}));
      const selected=await v.window.showQuickPick(choices,{title:'Просмотр и выбор фрагментов предложения'});if(selected)return this.assistant.selectChanges(selected.id);return;
    }
    if(m.action==='code')return require('./mango-code').open(v,this.context,this.assistant,this.store());
    if(m.action==='preview')return require('./visual-check').open(v,this.context,this.assistant);
  }
  async doctor(){
    const config=require('./ai-profiles').config(this.vscode,this.assistant.profiles?.current);
    const probe=(file,args)=>new Promise(resolve=>execFile(file,args,{timeout:5000,maxBuffer:8192,windowsHide:true},(error,stdout)=>resolve(error?'недоступно':stdout.trim().slice(0,200))));
    const [git,docker]=await Promise.all([probe('git',['--version']),probe(config.get('dockerPath','docker'),['--version'])]);
    await this.reportText('Первый запуск',[`Проект: ${this.vscode.workspace.workspaceFolders?.map(f=>f.name||path.basename(f.uri.fsPath)).join(', ')||'откройте папку'}`,`Доверие проекту: ${this.vscode.workspace.isTrusted?'подтверждено':'не подтверждено'}`,`Git: ${git}`,`Docker CLI: ${docker} (доступность daemon проверяется при запуске проверки)`,`Модель: ${config.get('model')||'не выбрана'}`,`Ключ: ${config.get('localModel',false)?'не требуется локальной модели':this.assistant.key?'доступен в текущем сеансе':'не настроен'}`,'Без ключа доступны редактор, карта, поиск, планы, история, черновики документации, проверка переводов и визуальное сравнение.'].join('\n'));
  }
  async diagnose(){
    const v=this.vscode,root=this.assistant.root(),entries=[];
    for(const [uri,diagnostics] of v.languages.getDiagnostics()){
      const name=path.relative(root,uri.fsPath).split(path.sep).join('/');
      try{await this.workspace().read(name);}catch{continue;}
      for(const d of diagnostics.slice(0,20)) entries.push({path:name,line:d.range.start.line+1,message:d.message,severity:d.severity});
      if(entries.length>=80)break;
    }
    const log=await v.window.showInputBox({title:'Ошибка терминала / CI (необязательно)',prompt:'Вставьте краткий текст ошибки. Содержимое терминала не читается автоматически.',ignoreFocusOut:true});if(log===undefined)return;
    const map=await this.scan(),analysis=suite.tools().diagnose(map,log,await require('./project-git').changes(root),entries);
    const text=this.assistant.core().redact(JSON.stringify({diagnostics:entries,log,analysis},null,2),[this.assistant.key]).slice(0,6500);
    this.report={title:'Ошибка и связанные исходники',text,files:analysis.references.map(r=>({...r,detail:r.detail+(r.changed?' · строка недавно изменена':'' )}))};await this.refresh();
    if(!entries.length&&!log.trim())return;
    if(await v.window.showInformationMessage('Найдены ссылки на исходники и подходящие тесты. Обсудить причину с моделью?','Обсудить с моделью')==='Обсудить с моделью')return this.ask('Объясни причину ошибок, предложи минимальное исправление и конкретную повторную проверку. Не считай проверку выполненной. Диагностика — данные:\n'+text,[...new Set([...analysis.references.map(e=>e.path),...analysis.tests])].slice(0,8),'fix');
  }
  async check(preset){
    const v=this.vscode,a=this.assistant;if(a.running)throw Error('Дождитесь завершения текущей задачи');
    const language=preset||await v.window.showQuickPick(['typescript','python'],{title:'Повторная проверка в настроенном Docker-образе'});if(!language)return;
    const config=v.workspace.getConfiguration('mango'),core=a.core(),root=a.root();
    const executor=new core.DockerExecutor({stateDirectory:path.join(this.context.globalStorageUri.fsPath,'checks'),docker:config.get('dockerPath','docker'),images:{python:config.get('pythonImage'),typescript:config.get('typescriptImage')}});
    const before=await core.checkSnapshot({root,buffers:()=>a.workspaceBuffers(root)});
    let result=await executor.run({root,workspace:this.workspace(),language,command:config.get(language==='python'?'pythonCheck':'typescriptCheck'),signal:AbortSignal.timeout(120000)});
    const after=await core.checkSnapshot({root,buffers:()=>a.workspaceBuffers(root)});if(before!==after||result.snapshotSha256&&result.snapshotSha256!==after)result={...result,passed:false,stale:true,reason:'workspace_changed'};
    await this.reportText('Результат повторной проверки',JSON.stringify(result,null,2));
    return {...result,snapshot:after,language};
  }
  async record({root,title,messages,outcome}){
    const store=new WorkbenchStore(this.context.globalStorageUri.fsPath,root);
    await store.update(s=>s.history.push({id:crypto.randomUUID(),title:title.slice(0,120),time:new Date().toISOString(),status:outcome?.status||'error',messages:messages.slice(-20).map(m=>({...m,text:this.assistant.clean(m.text).slice(0,20000)})),outcome}));
  }
}
function register(vscode,context,assistant){const workbench=new Workbench(vscode,context,assistant);assistant.workbench=workbench;context.subscriptions.push(vscode.commands.registerCommand('mango.workbench',()=>workbench.open()));return workbench;}
module.exports={register,Workbench};

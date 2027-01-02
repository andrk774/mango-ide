'use strict';
const vscode=require('vscode');
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {hash,safePath,validateProposal,sensitive,parseMessage,assertRenameTarget}=require('./policy');
const {Profiles,config:profileConfig}=require('./ai-profiles');
const {SecretStore}=require('./secret-store');
const {caseOnly,exact,stagedRename,recoverRename}=require('./rename');
const {capturePermissions,restorePermissions}=require('./file-metadata');
const artex=require('./artex');
const {bootScript}=require('./panel-bootstrap');
let active;
function activate(context){
  require('./screen31').register(vscode,context);
  const controller=new Assistant(context);active=controller;
  require('./codex-review').register(vscode,context,controller);
  require('./team11').register(vscode,context,controller);
  require('./workbench').register(vscode,context,controller);
  require('./developer').register(vscode,context,controller);
  require('./tools').register(vscode,context,controller);
  void controller.recoverChecks().catch(e=>{controller.state=controller.clean(e.message);controller.publish();});
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('mango.assistant',controller),
    vscode.commands.registerCommand('mango.chooseAssistant',()=>require('./assistant-hub').open(vscode)),
    vscode.commands.registerCommand('mango.connectKeyOneDay',()=>require('./keyoneday').connect(vscode,controller)),
    vscode.commands.registerCommand('mango.open',()=>controller.focus(false)),
    vscode.commands.registerCommand('mango.artex',()=>controller.focus(true)),
    vscode.commands.registerCommand('mango.configure',()=>controller.configure()),
    vscode.commands.registerCommand('mango.stop',()=>controller.stop()),
    vscode.commands.registerCommand('mango.undo',()=>controller.undo()),
    vscode.commands.registerCommand('mango.recover',()=>controller.recover()),
    vscode.commands.registerCommand('mango.reconcileBudget',()=>controller.reconcileBudget()),
    vscode.commands.registerCommand('mango.forgetKey',async()=>{await controller.keyLoadPromise;if(controller.running||controller.aiRunning)throw Error('Сначала завершите задачу');if(controller.profiles?.current)return controller.profiles.edit(()=>controller.profiles.forget(controller.profiles.active));controller.key='';await controller.vault.clear();controller.state='Ключ удалён';controller.publish();}),
    vscode.commands.registerCommand('mango.clearHistory',()=>controller.clear()));
  const previewChanges=new vscode.EventEmitter();
  context.subscriptions.push(previewChanges,vscode.workspace.registerTextDocumentContentProvider('mango-preview',{
    onDidChange:previewChanges.event,
    provideTextDocumentContent:uri=>controller.previews.get(uri.toString())||''
  }),{dispose:()=>controller.stop()});
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(()=>{
    controller.resetWorkspace();
    // VS Code caches open virtual documents independently of the provider.
    for(const {uri} of vscode.workspace.textDocuments)if(uri.scheme==='mango-preview')previewChanges.fire(uri);
  }));
}
function deactivate(){active?.stop();}
class Assistant{
  workspaceVersion=0;
  constructor(context){this.context=context;this.vault=new SecretStore(context.secrets,process.platform,()=>vscode.commands.executeCommand('_mango.secretStorageStatus'));this.key='';this.mode='review';this.state='Провайдер не настроен';this.messages=[];this.proposals=new Map();this.previews=new Map();this.seen=new Set();this.taskId='ui';this.session=null;this.running=false;this.cancelled=false;this.lastOperation=null;this.chain=Promise.resolve();this.lastOutcome=null;this.progress=null;this.profiles=context.globalState?new Profiles(vscode,this):null;this.restorePromise=this.restore();this.keyLoadPromise=context.secrets?this.restorePromise.then(()=>this.profiles?this.profiles.restore():this.vault.load()).then(key=>{if(!this.restoredInterrupted&&this.profiles?.current?.localModel)this.profiles.show(this.profiles.current,'');if(key){this.key=key;if(!this.restoredInterrupted)this.state='Готово · ключ из защищённого хранилища';this.publish();}}).catch(()=>{this.state=(this.restoredInterrupted?'Предыдущая задача прервана. Автоповтор отключён. ':'')+'Хранилище недоступно. Введите ключ на текущий сеанс';this.publish();}):Promise.resolve();}
  root(){const folders=vscode.workspace.workspaceFolders;if(!vscode.workspace.isTrusted)throw new Error('Сначала подтвердите доверие проекту');if(!folders||folders.length!==1||folders[0].uri.scheme!=='file')throw new Error('Откройте одну локальную папку проекта');return folders[0].uri.fsPath;}
  resetWorkspace(){
    // A path alone cannot distinguish switching away and back during an async operation.
    this.workspaceVersion++;
    this.cancelTask();
    this.taskId=crypto.randomUUID();
    this.mode='review';this.artex=null;this.accepted=undefined;
    this.running=false;this.session=null;this.progress=null;
    this.contextNames=[];this.requestBuffers=undefined;
    this.proposals.clear();this.previews.clear();this.seen.clear();
    this.lastOperation=null;this.messages=[];this.lastOutcome=null;
    if(this.workbench){
      this.workbench.panel?.dispose();this.workbench.report=null;
      this.workbench.indexCache?.clear();this.workbench.indexRoot=undefined;
    }
    this.state='Проект изменился. Предыдущая задача остановлена.';
    this.publish();
  }
  checkWorkspace(version){
    if(version!==this.workspaceVersion)throw Error('Проект изменился');
  }
  async restore(){
    const version=this.workspaceVersion;
    try{
      const data=JSON.parse(await fs.readFile(path.join(this.context.globalStorageUri.fsPath,'history.json'),'utf8'));
      if(!data.root&&Array.isArray(data.messages)&&data.messages.length){
        this.legacyHistoryUnarchived=true;
        const encoded=JSON.stringify(data),archive=path.join(this.context.globalStorageUri.fsPath,'history-legacy-'+hash(encoded).slice(0,24)+'.json');
        await fs.writeFile(archive,encoded,{mode:0o600,flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});
        this.legacyHistoryUnarchived=false;
      }
      if(version!==this.workspaceVersion)return;
      let same=false;try{same=data.root===this.root();}catch{}
      this.messages=same?(data.messages||[]):[];this.lastOutcome=same&&data.lastOutcome?{...data.lastOutcome,historical:true}:null;
      this.restoredInterrupted=!!data.running;this.state=data.running?'Предыдущая задача прервана. Автоповтор отключён':'Провайдер не настроен';this.publish();
    }catch(e){if(this.legacyHistoryUnarchived){this.state='Старая история не архивирована; запись новой истории остановлена';this.publish();}}
  }
  async save(){const version=this.workspaceVersion;if(this.legacyHistoryUnarchived)throw Error('Сначала сохраните старую историю; перезапись заблокирована');await fs.mkdir(this.context.globalStorageUri.fsPath,{recursive:true});if(version!==this.workspaceVersion)return;await fs.writeFile(path.join(this.context.globalStorageUri.fsPath,'history.json'),JSON.stringify({version:1,root:(()=>{try{return this.root();}catch{return null;}})(),messages:this.messages.slice(-100),running:this.running,lastOutcome:this.lastOutcome}),{mode:0o600});}
  keys(){return [...new Set([this.key,...(this.profiles?.memory.values()||[])].filter(Boolean))];}
  clean(value){return this.keys().reduce((s,k)=>s.split(k).join('[REDACTED]'),String(value)).replace(/\bsk-[a-zA-Z0-9_-]{12,}\b/g,'[REDACTED]');}
  async configure(){return require('./model-settings').configure(vscode,this);}
  resolveWebviewView(view){this.viewListener?.dispose();this.view=view;view.webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'media')]};
    const nonce=crypto.randomBytes(24).toString('hex');const script=view.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','panel.js'));const style=view.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','panel.css'));
    view.webview.html=`<!doctype html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${style}"></head><body>
<header>
 <div class="brand"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 32 32"><path fill="#ffa548" d="M19 6C7 4 8 14 4 18c-7 10 9 17 20 9C33 20 30 8 19 6Z"/><path d="M18 7Q20 0 31 2Q28 8 18 7" fill="#68b489"/><path d="m8 21 4-7 3 7 5-7 2 7" fill="none" stroke="#442511" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Mango</div>
 <details id="tools">
  <summary title="Инструменты и настройки" aria-label="Инструменты и настройки"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></summary>
  <nav aria-label="Инструменты">
   <button id="profiles" type="button">Модели и расход</button>
   <button id="configure" type="button">Добавить провайдера</button>
   <button id="team11" type="button">Команда Mango 11</button>
   <button id="workbench" type="button">План и документация</button>
   <button id="clear" type="button" hidden>Удалить историю обоих помощников</button>
  </nav>
 </details>
</header>
<main id="thread">
 <section id="panel-error" role="alert" hidden><h2>Не удалось загрузить помощника</h2><p>Повторная загрузка не отправит запрос модели.</p><button id="panel-retry" type="button">Повторить загрузку</button></section>
 ${artex.markup}
 <section id="mango-intro">
  <div id="empty">
   <svg class="fruit" aria-hidden="true" width="74" height="66" viewBox="0 0 92 80">
    <path d="M57 21Q57 5 82 6Q76 24 57 21" fill="#76b88c"/>
    <path d="M52 19C32 8 23 29 11 42C-6 62 26 84 55 69C83 54 76 24 52 19" fill="#ffa443"/>
    <path d="M9 58q33 24 60-25C81 72 21 89 9 58" fill="#f27e32"/>
    <path d="m31 37 8 7-8 7m14 0h9" stroke="#4a291c" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
   </svg>
   <h1 id="welcome">Подключите модель</h1>
   <p id="hint">Вставьте API-ключ и выберите модель, чтобы начать работу с кодом.</p>
  </div>
  <div id="connect">
   <button id="keyoneday" type="button" class="primary">Подключить KeyOneDay</button>
   <button id="other" type="button">Другой провайдер</button>
   <p id="keyoneday-help">Для ключа откроется скрытое поле.</p>
  </div>
  <div id="ideas" hidden>
   <button id="idea-explain" type="button"><svg viewBox="0 0 24 24"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>Объяснить код</button>
   <button id="idea-fix" type="button"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6m-11-14v4m0 2v.1"/></svg>Найти ошибку</button>
   <button id="idea-test" type="button"><svg viewBox="0 0 24 24"><path d="M8 3h8M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8"/></svg>Написать тесты</button>
  </div>
 </section>
 <section id="messages" aria-label="Диалог" aria-live="polite"></section>
 <section id="proposals" aria-label="Изменения"></section>
 <section id="outcome" aria-label="Результат задачи"></section>
 <div id="context"></div>
</main>
<footer>
 <div class="status"><span id="state" role="status">Загрузка помощника…</span><span id="budget"></span><span id="progress"></span></div>
 <div id="session" hidden>
  <button type="button" id="model" title="Выбрать модель"></button>
  <button id="undo" type="button" hidden>Отменить изменения</button>
 </div>
 <form id="form">
  <label for="prompt" id="prompt-label">Задача по открытому файлу</label>
  <textarea id="prompt" maxlength="8000" rows="3" placeholder="Опишите задачу…"></textarea>
  <div class="actions">
   <div id="mango-mode"><select id="mode" aria-label="Режим правок">
    <option value="review" title="Сначала просмотреть изменения">Проверка</option>
    <option value="auto" title="Автоматически применять разрешённые изменения">Авто</option>
   </select></div>
   <button id="stop" type="button" disabled>Стоп</button>
   <button class="primary" id="send" title="Отправить · Enter" type="submit">Отправить</button>
  </div>
 </form>
 <p class="footnote" id="context-note">Модель может получить открытый файл с несохранёнными правками и связанные файлы проекта.</p>
</footer>
<script nonce="${nonce}">${bootScript}</script><script nonce="${nonce}" src="${script}"></script></body></html>`;
    this.viewListener=view.webview.onDidReceiveMessage(message=>{
      if(message?.type==='stop'){try{parseMessage(message);if(message.taskId===this.taskId)this.stop();}catch{}return;}
      const version=this.workspaceVersion;
      this.chain=this.chain.then(async()=>{
        if(version!==this.workspaceVersion)return;
        try{
          const m=parseMessage(message);
          if(m.taskId!==this.taskId){if(m.type==='ready')this.publish();return;}
          if(this.seen.has(m.requestId))return;
          this.seen.add(m.requestId);
          if(this.seen.size>1000)this.seen.delete(this.seen.values().next().value);
          await this.dispatch(m);
        }catch(e){if(version===this.workspaceVersion){this.state=this.clean(e.message);this.publish();}}
      });
    },undefined,this.context.subscriptions);this.publish();
  }
  async chooseArtex(enabled){
    const version=this.workspaceVersion;
    if(this.running||this.aiRunning||this.profiles?.busy)throw Error('Дождитесь текущей задачи или остановите её.');
    const binding=enabled?await artex.capture(this.root(),vscode.window.activeTextEditor):null;
    await this.keyLoadPromise;
    this.checkWorkspace(version);
    if(this.running||this.aiRunning||this.profiles?.busy)throw Error('Задача уже запущена.');
    if(binding)artex.check(binding,this.root(),vscode.workspace.textDocuments);
    this.artex=binding;
    const local=vscode.workspace.getConfiguration('mango').get('localModel',false);
    this.state=local?'Локальная модель':this.key?'Модель настроена':'Выберите модель в настройках';
    this.publish();
  }
  async focus(enabled){
    if(!this.running&&(enabled||this.artex))await this.chooseArtex(enabled);
    return vscode.commands.executeCommand('mango.assistant.focus');
  }
  async startArtex(message){
    if(this.running||this.aiRunning||this.profiles?.busy)throw Error('Задача уже запущена.');
    const {prompt,options}=artex.request(this.artex,message);
    artex.check(options.binding,this.root(),vscode.workspace.textDocuments);
    if(options.tool){
      if(!vscode.workspace.isTrusted)throw Error('Откройте доверенный проект для работы с материалами редактора.');
      const content=artex.localResult(options.binding,options.tool,message.prompt.trim());
      const version=this.workspaceVersion;
      const result=await vscode.workspace.openTextDocument({content,language:'plaintext'});
      this.checkWorkspace(version);
      await vscode.window.showTextDocument(result,{preview:false,preserveFocus:true});
      this.checkWorkspace(version);
      this.accepted=message.requestId;
      this.state='Результат открыт в отдельном документе. Модель не использовалась.';
      this.publish();
      return;
    }
    options.requestId=message.requestId;
    return this.run(prompt,options);
  }
  publish(){
    const owner=this.artex?'artex':undefined;
    const current=this.messages.at(-1)?.assistant===owner;
    this.view?.webview.postMessage({version:1,type:'state',data:{taskId:this.taskId,artex:this.artex?.view||null,canUndo:!!this.lastOperation,hasHistory:!!this.messages.length,accepted:this.accepted,
      modelName:this.profiles?.current?.model?this.clean(this.profiles.current.model):'',
      keyOneDayPack:require('./keyoneday').isPack(this.profiles?.current),
      state:this.state,mode:this.mode,running:this.running,configured:!!this.key||!!(this.profiles?this.profiles.current?.localModel:vscode.workspace.getConfiguration?.('mango')?.get('localModel',false)),messages:this.messages.filter(m=>m.assistant===owner).slice(-100),budget:this.sessionUsesPack||this.profiles?.current?.billingMode==='keyoneday-pack'?null:this.session?.budget||null,outcome:current?this.lastOutcome:null,progress:this.progress,proposals:[...this.proposals.entries()].filter(([,p])=>p.assistant===owner).map(([id,p])=>({id,summary:p.summary,files:p.files.map(f=>({path:f.path,operation:f.operation,to:f.to})),applied:p.applied})),context:current?this.contextNames||[]:[]}});}
  async dispatch(m){const version=this.workspaceVersion;if(m.type!=='ready'&&m.taskId!==this.taskId)throw new Error('Устаревшее действие');switch(m.type){case'ready':return this.publish();case'reload':this.stop();return this.resolveWebviewView(this.view);case'configure':return this.configure();
      case'profiles':return vscode.commands.executeCommand('mango.tools.ai');
      case'keyoneday':
        if(this.running||this.aiRunning||this.profiles?.busy)throw Error('Сначала завершите текущую задачу');
        return require('./keyoneday').connect(vscode,this,true);
      case'team11':return vscode.commands.executeCommand('mango.team11');case'workbench':return this.workbench.open();case'selectChanges':return this.selectChanges(m.id);case'clear':return this.clear();case'undo':return this.undo();case'diff':return this.diff(m.id);case'apply':return this.apply(m.id,true);case'mode':if(this.running||this.aiRunning||this.profiles?.busy)throw new Error('Сначала остановите задачу');if(m.mode==='auto'){this.root();const answer=await vscode.window.showWarningMessage('Разрешить чтение и применение изменений в текущем проекте? Проверки выполняются только в Docker. Настройки исполнения всегда требуют Review.',{modal:true},'Разрешить');if(answer!=='Разрешить'||version!==this.workspaceVersion)return;}this.mode=m.mode==='auto'?'auto':'review';this.publish();return;case'artex':return this.chooseArtex(true);
      case'mango':return this.chooseArtex(false);
      case'artexRun':void this.startArtex(m).catch(e=>{if(version!==this.workspaceVersion)return;this.state=this.clean(e.message);this.publish();});return;
      case'send':if(this.artex)throw Error('Выберите действие Artex');void this.run(m.prompt,{requestId:m.requestId});return;}}
  outcomeState(outcome){return ({verified:'Проверки пройдены',incomplete:'Задача не завершена',proposed:'Ожидается решение',completed:'Ответ получен',stopped:'Остановлено',error:'Задача завершилась с ошибкой'})[outcome?.status]||'Ответ получен';}
  workspaceBuffers(root){
    return Object.fromEntries(vscode.workspace.textDocuments.filter(d=>d.uri.scheme==='file').flatMap(d=>{
      const relative=path.relative(root,d.uri.fsPath);
      return relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)?[[relative.split(path.sep).join('/'),{text:d.getText(),version:d.version,dirty:d.isDirty}]]:[];
    }));
  }
  async run(prompt,options={}){
    if(this.running||this.aiRunning||this.profiles?.busy)return;
    const version=this.workspaceVersion;
    if(options.assistant!=='artex')this.artex=null;
    const tag=options.assistant==='artex'?{assistant:'artex'}:{};
    prompt=this.clean(prompt);
    const displayPrompt=this.clean(options.displayPrompt||prompt);
    this.running=true;this.cancelled=false;this.lastOutcome=null;this.progress=null;let historyRoot,historyStart,pack=false;
    // Save the billing mode with this turn. Changing profiles must not relabel older results.
    const resultForHistory=value=>pack&&value?{...value,billingMode:'keyoneday-pack'}:value;
    try{
      await this.restorePromise;await this.keyLoadPromise;
      this.checkWorkspace(version);
      if(this.cancelled){this.state='Остановлено';throw new Error('Задача остановлена');}
      const root=this.root();historyRoot=root;
      const selected=this.profiles?await this.profiles.route(options.role,root):null;
      this.checkWorkspace(version);
      if(this.cancelled||this.root()!==root)throw Error('Задача остановлена');
      const profile=selected?.p,config=profileConfig(vscode,profile),apiKey=selected?.key??this.key;
      const local=config.get('localModel',false);
      if(!apiKey&&!local)throw new Error('Настройте провайдер в Центре ИИ');
      prompt=this.clean(prompt);
      if(profile?.billingMode==='keyoneday-pack'){
        if(!require('./keyoneday').isPack(profile))throw Error('Проверьте настройки пакета KeyOneDay');
        pack=true;
      }
      if(!local&&!pack&&!(config.get('inputPrice')>0&&config.get('outputPrice')>0))throw new Error('Задайте подтверждённые ценовые потолки в настройке модели');
      const readBuffers=()=>{
        this.checkWorkspace(version);
        if(options.binding)artex.check(options.binding,this.root(),vscode.workspace.textDocuments);
        return this.workspaceBuffers(root);
      };
      const editor=vscode.window.activeTextEditor,names=[],buffers=readBuffers();
      if(options.contextPaths!==undefined){
        if(!Array.isArray(options.contextPaths)||options.contextPaths.length>12)throw Error('Выберите не более 12 файлов');
        for(const name of options.contextPaths){await safePath(root,name);names.push(name);}
      }else if(editor?.document.uri.scheme==='file'){
        const name=path.relative(root,editor.document.uri.fsPath).split(path.sep).join('/');
        await safePath(root,name);
        if(editor.document.getText().length>64000)throw new Error('Открытый файл превышает лимит контекста');
        names.push(name);
      }
      const projectRules=(await new (require('./workbench-store').WorkbenchStore)(this.context.globalStorageUri.fsPath,root).read()).projectRules;
      this.checkWorkspace(version);
      if(this.cancelled)throw new Error('Задача остановлена');
      const modelKey={fix:'fixModel',explain:'explainModel',plan:'planModel'}[options.role];
      const runMode=options.mode||this.mode;
      const checkLanguage=['typescript','python'].includes(options.checkLanguage)?options.checkLanguage:names.some(n=>/\.py$/i.test(n))?'python':names.some(n=>/\.[cm]?[jt]sx?$/i.test(n))?'typescript':undefined;
      this.requestBuffers=buffers;this.contextNames=names.map(name=>({path:name,dirty:!!buffers[name]?.dirty}));
      this.lastOutcome=null;this.progress={modelCalls:0,maxCalls:4,remainingCalls:4};
      const conversation=this.messages.filter(m=>m.profileId===profile?.id&&m.assistant===tag.assistant).slice(-6).map(m=>({role:m.role,text:this.clean(m.text).slice(0,2000)}));
      this.taskId=crypto.randomUUID();this.running=true;this.state='Выполняется';this.accepted=options.requestId;historyStart=this.messages.length;this.messages.push({role:'user',text:displayPrompt,profileId:profile?.id,...tag});await this.save();
      this.checkWorkspace(version);this.publish();
      if(this.cancelled)throw new Error('Задача остановлена');
      const core=this.core();
      const executor=new core.DockerExecutor({stateDirectory:path.join(this.context.globalStorageUri.fsPath,'checks'),docker:config.get('dockerPath','docker'),images:{python:config.get('pythonImage'),typescript:config.get('typescriptImage')}});
      this.sessionUsesPack=pack;
      this.session=core.createSession({
        root,...tag,sessionId:'workspace-'+hash(root).slice(0,48),apiKey:local?'':apiKey,profileId:profile?.id,excludedKeys:this.keys(),local,providerKind:config.get('providerKind','openai'),model:(modelKey&&config.get(modelKey))||config.get('model'),projectRules,endpoint:config.get('endpoint'),budgetUsd:config.get('budget'),billingMode:profile?.billingMode,taskBudgetUsd:pack?undefined:config.get('taskBudget',0.25),readOnly:!!options.readOnly,conversation,
        inputUsdPerMillion:pack?undefined:local?0:config.get('inputPrice'),outputUsdPerMillion:pack?undefined:local?0:config.get('outputPrice'),cachePrices:local||pack?undefined:config.get('cachePrices'),historyDirectory:path.join(this.context.globalStorageUri.fsPath,'sessions'),
        mode:runMode,trusted:true,isTrusted:()=>version===this.workspaceVersion&&vscode.workspace.isTrusted&&this.root()===root,allowApply:runMode==='auto'&&!options.readOnly,allowChecks:runMode==='auto'&&!options.readOnly,checkLanguage,buffers:async()=>readBuffers(),
        onCheck:async({language},signal)=>{this.checkWorkspace(version);return executor.run({root,workspace:new core.Workspace(root,{secrets:this.keys(),maxBytes:100*1024*1024,buffers:async()=>readBuffers()}),language,command:config.get(language==='python'?'pythonCheck':'typescriptCheck'),signal});},
        onProposal:async raw=>{this.checkWorkspace(version);return this.prepare(raw,profile?.id);},
        onApply:async({proposalId})=>{this.checkWorkspace(version);return this.apply(proposalId,false);}
      });
      this.messages.push({role:'assistant',text:'',...tag,profileId:profile?.id});const index=this.messages.length-1;
      const result=await this.session.run(prompt,names,event=>{
        if(version!==this.workspaceVersion||this.cancelled&&event.type!=='outcome')return;
        if(event.type==='text')this.messages[index].text+=this.clean(typeof event.data==='string'?event.data:event.data?.text||'');
        if(event.type==='tool')this.state='Инструмент: '+this.clean(event.data?.name||'выполняется');
        if(event.type==='progress')this.progress=event.data;
        if(event.type==='outcome')this.lastOutcome=resultForHistory(event.data);
        if(event.type==='context'){
          const files=Array.isArray(event.data)?event.data:[event.data];
          for(const f of files){if(!f?.path)continue;const old=this.contextNames.find(c=>c.path===f.path);if(old)Object.assign(old,{dirty:f.dirty});else this.contextNames.push({path:f.path,dirty:f.dirty});}
        }
        this.publish();
      });
      if(version!==this.workspaceVersion)return;
      if(result){this.lastOutcome=resultForHistory(result);if(!this.messages[index].text&&result.text)this.messages[index].text=this.clean(result.text);}
      if(!this.cancelled)this.state=result?this.outcomeState(result):[...this.proposals.values()].some(p=>!p.applied)?'Ожидается решение':'Ответ получен';
    }catch(e){
      if(version!==this.workspaceVersion)return;
      if(e.outcome)this.lastOutcome=resultForHistory(e.outcome);
      if(!this.cancelled)this.state='Ошибка: '+this.clean(e.message);
    }finally{
      if(version===this.workspaceVersion){
        this.running=false;
        let sameRoot=false;try{sameRoot=this.root()===historyRoot;}catch{}
        if(historyRoot&&!sameRoot){this.messages=[];this.lastOutcome=null;this.state='Проект изменился. Предыдущая задача остановлена.';}
        else await this.save();
        if(version===this.workspaceVersion&&sameRoot&&this.workbench&&historyStart!==undefined&&this.messages.length===historyStart+2){
          try{await this.workbench.record({root:historyRoot,title:displayPrompt,messages:this.messages.slice(-2),outcome:JSON.parse(this.clean(JSON.stringify(this.lastOutcome)))});}
          catch(e){if(version===this.workspaceVersion)this.state+=' · История не сохранена: '+this.clean(e.message);}
        }
        if(version===this.workspaceVersion)this.publish();
      }
    }
    if(version===this.workspaceVersion)return this.lastOutcome;
  }
  cancelTask(){this.aiRunning?.abort();this.cancelled=true;this.session?.cancel();}
  stop(){this.cancelTask();this.state='Остановлено';this.publish();}
  async clear(){const version=this.workspaceVersion;if(this.running)throw new Error('Сначала остановите задачу');const answer=await vscode.window.showWarningMessage('Удалить локальную историю диалога?',{modal:true},'Удалить');if(answer!=='Удалить'||version!==this.workspaceVersion)return;this.messages=[];this.lastOutcome=null;this.progress=null;await this.save();this.publish();}
  async prepare(raw,authorProfile){
    const version=this.workspaceVersion;
    const value={summary:raw.summary,files:(raw.changes||raw.files||[]).map(x=>({...x,operation:x.operation==='write'?'edit':x.operation}))};const proposal=validateProposal(value);if(this.artex)proposal.assistant='artex';if(this.keys().some(k=>JSON.stringify(proposal).includes(k)))throw new Error('Секрет обнаружен в предложении');proposal.root=this.root();proposal.authorProfile=authorProfile;proposal.before=[];for(const file of proposal.files){const absolute=await safePath(proposal.root,file.path,file.operation==='create');const uri=vscode.Uri.file(absolute);let doc;let bytes=null;try{bytes=await fs.readFile(absolute);doc=await vscode.workspace.openTextDocument(uri);}catch(e){if(file.operation!=='create')throw e;}if(doc?.isDirty&&['delete','rename'].includes(file.operation))throw new Error('Сначала сохраните или отмените несохранённые изменения перед удалением/переименованием');if(file.operation!=='create'){const base=raw.bases?.[file.path]||this.requestBuffers?.[file.path];if(!base||base.text!==doc?.getText()||base.version!=null&&base.version!==doc?.version)throw new Error('Конфликт: предложение не соответствует прочитанной версии файла');}if(file.operation==='create'&&bytes!==null)throw new Error('Новый файл уже существует');if(file.to)await assertRenameTarget(proposal.root,file.path,file.to);
      if(this.keys().some(k=>doc?.getText().includes(k)||bytes?.includes(Buffer.from(k))))throw new Error('Секрет обнаружен в исходном файле');proposal.before.push({uri:uri.toString(),text:doc?.getText()??null,version:doc?.version??null,diskHash:bytes?hash(bytes):null,mode:bytes?(await fs.stat(absolute)).mode:null,permissions:bytes&&file.operation==='delete'?await capturePermissions(proposal.root,file.path):null,bytes:bytes?.toString('base64')??null,dirty:doc?.isDirty||false});}
    this.checkWorkspace(version);
    const id=crypto.randomUUID();this.proposals.set(id,proposal);this.state='Ожидается решение';this.publish();return {proposalId:id};}
  async diff(id){
    const version=this.workspaceVersion;
    const p=this.proposals.get(id);if(!p)throw new Error('Предложение не найдено');
    for(let i=0;i<p.files.length;i++){
      const f=p.files[i],b=p.before[i];
      const left=vscode.Uri.parse(`mango-preview:/${id}/${i}/before`),right=vscode.Uri.parse(`mango-preview:/${id}/${i}/after`);
      this.previews.set(left.toString(),b.text||'');
      this.previews.set(right.toString(),f.operation==='delete'?'':f.operation==='rename'?b.text:f.content);
      await vscode.commands.executeCommand('vscode.diff',left,right,`${f.path} · ${f.operation}`,{preview:true});
      this.checkWorkspace(version);
    }
  }
  async selectChanges(id){
    const version=this.workspaceVersion;
    if(this.running)throw Error('Сначала остановите агента');
    const p=this.proposals.get(id);if(!p||p.applied)throw Error('Предложение недоступно');await this.verify(p);
    const {chunks,selectChunks}=require('./review-chunks'),choices=[],parts=new Map();
    p.files.forEach((f,i)=>{if(f.operation==='edit'){const items=chunks(p.before[i].text,f.content);parts.set(i,items);items.forEach((c,j)=>choices.push({label:f.path+':'+(c.start+1)+'–'+Math.max(c.start+1,c.end),description:c.wholeFile?'Весь файл (лимит сравнения)':c.after.slice(0,100),i,j,picked:true}));}else choices.push({label:f.operation+' · '+f.path,i,picked:true});});
    const selected=await vscode.window.showQuickPick(choices,{canPickMany:true,title:'Выберите фрагменты. Исключённые изменения не будут применены.'});if(!selected?.length)return;
    await this.verify(p);this.checkWorkspace(version);const files=[];
    p.files.forEach((f,i)=>{const picks=selected.filter(c=>c.i===i);if(!picks.length)return;files.push(f.operation==='edit'?{...f,content:selectChunks(p.before[i].text,parts.get(i),picks.map(c=>c.j))}:f);});
    const bases=Object.fromEntries(p.files.map((f,i)=>[f.path,{text:p.before[i].text,version:p.before[i].version}]));
    const next=await this.prepare({summary:p.summary+' · выбранные изменения',files,bases});
    this.proposals.delete(id);this.publish();return this.apply(next.proposalId,true);
  }
  async verify(p,after=false){this.root();if(this.root()!==p.root)throw new Error('Проект изменился');for(let i=0;i<p.files.length;i++){const f=p.files[i];await safePath(p.root,f.path,f.operation==='create');if(f.to)await assertRenameTarget(p.root,f.path,f.to); const before=p.before[i];let bytes;try{bytes=await fs.readFile(path.join(p.root,f.path));}catch(e){if(e.code!=='ENOENT')throw e;}if((bytes?hash(bytes):null)!==before.diskHash)throw new Error('Конфликт: файл изменён на диске');if(before.permissions&&(await capturePermissions(p.root,f.path))?.sddl!==before.permissions.sddl)throw new Error('Конфликт: права файла изменены');const doc=vscode.workspace.textDocuments.find(d=>d.uri.toString()===before.uri);if(doc&&(doc.version!==before.version||doc.getText()!==before.text))throw new Error('Конфликт: документ изменён пользователем');}}
  async apply(id,user){
    const version=this.workspaceVersion;
    const p=this.proposals.get(id);if(!p||p.applied)throw new Error('Предложение уже применено или отсутствует');if(this.cancelled)throw new Error('Задача остановлена');if(!user&&(p.assistant==='artex'||this.mode!=='auto'||p.files.some(f=>sensitive(f.path)||f.to&&sensitive(f.to))))throw new Error('Требуется просмотр и подтверждение diff');if(user){await this.diff(id);const answer=await vscode.window.showWarningMessage(`Применить показанное предложение: ${p.files.length} файлов?`,{modal:true},'Применить');if(answer!=='Применить')return {applied:false};}await this.verify(p);const edit=new vscode.WorkspaceEdit();for(let i=0;i<p.files.length;i++){const f=p.files[i],b=p.before[i],uri=vscode.Uri.parse(b.uri);if(f.operation==='delete')edit.deleteFile(uri);else if(f.operation==='rename'){if(!caseOnly(f.path,f.to))edit.renameFile(uri,vscode.Uri.file(path.join(p.root,f.to)),{overwrite:false});}else if(f.operation==='create')edit.createFile(uri,{contents:Buffer.from(f.content),overwrite:false});else{const doc=await vscode.workspace.openTextDocument(uri);edit.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),f.content);}}
    this.checkWorkspace(version);
    await this.writeJournal(id,p,'prepared');if(this.cancelled)throw new Error('Задача остановлена');await this.verify(p);this.checkWorkspace(version);const ok=p.files.every(f=>f.operation==='rename'&&caseOnly(f.path,f.to))||await vscode.workspace.applyEdit(edit);if(!ok){await this.writeJournal(id,p,'recovery_required');throw new Error('Редактор отклонил изменение. Проверьте журнал восстановления; не повторяйте автоматически');}try{for(let i=0;i<p.files.length;i++){const f=p.files[i];if(f.operation==='rename'&&caseOnly(f.path,f.to)){p.renameProgress??={};await stagedRename(vscode,p.root,f.path,f.to,p.before[i].diskHash,null,async record=>{p.renameProgress[i]=record;await this.writeJournal(id,p,'prepared');});}}}catch(e){await this.writeJournal(id,p,'recovery_required');throw e;}p.applied=true;p.after=[];for(const f of p.files){const uri=vscode.Uri.file(path.join(p.root,f.operation==='rename'?f.to:f.path));if(f.operation==='delete'){p.after.push(null);continue;}const doc=await vscode.workspace.openTextDocument(uri);p.after.push({uri:uri.toString(),text:doc.getText(),version:doc.version});}
    if(version===this.workspaceVersion)this.lastOperation={id,p};
    await this.writeJournal(id,p,'applied');this.checkWorkspace(version);this.publish();return {applied:true,proposalId:id};}
  async writeJournal(id,p,state){const dir=path.join(this.context.globalStorageUri.fsPath,'operations');await fs.mkdir(dir,{recursive:true});const target=path.join(dir,id+'.json'),temp=target+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temp,JSON.stringify({version:1,state,root:p.root,files:p.files,before:p.before,after:p.after,renameProgress:p.renameProgress}),{mode:0o600,flag:'wx'});await fs.rename(temp,target);}
  async recover(){
    const version=this.workspaceVersion;
    if(this.running)throw new Error('Сначала остановите агента');const root=this.root(),dir=path.join(this.context.globalStorageUri.fsPath,'operations');let names;try{names=await fs.readdir(dir);}catch(e){if(e.code==='ENOENT')throw new Error('Журнал восстановления пуст');throw e;}
    const choices=[];for(const name of names){if(!/^[a-f0-9-]+\.json$/.test(name))continue;const item=JSON.parse(await fs.readFile(path.join(dir,name),'utf8'));if(item.root===root&&['prepared','recovery_required','applied'].includes(item.state))choices.push({label:name.slice(0,-5),description:item.state,record:item});}
    this.checkWorkspace(version);
    const choice=await vscode.window.showQuickPick(choices,{title:'Восстановить checkpoint Mango для текущего проекта'});if(!choice)return;this.checkWorkspace(version);const p=choice.record;validateProposal({files:p.files});if(p.before.length!==p.files.length)throw new Error('Повреждённый журнал');const edit=new vscode.WorkspaceEdit();const guards=[];
    for(let i=0;i<p.files.length;i++){
      const f=p.files[i],b=p.before[i];await safePath(root,f.path,true);const original=vscode.Uri.file(path.join(root,f.path));if(b.uri!==original.toString())throw new Error('Путь журнала не совпадает с проектом');
      const read=async uri=>{try{const disk=await fs.readFile(uri.fsPath);const doc=await vscode.workspace.openTextDocument(uri);guards.push({uri,version:doc.version,text:doc.getText(),diskHash:hash(disk)});return {disk,doc,text:doc.getText()};}catch(e){if(e.code==='ENOENT'||e.code==='FileNotFound'){guards.push({uri,missing:true});return null;}throw e;}};
      let current=await read(original);const expected=f.operation==='edit'||f.operation==='create'?f.content:b.text;
      if(current&&current.text!==b.text&&current.text!==expected)throw new Error('Конфликт восстановления: обнаружены посторонние правки');
      if(current){const diskHash=hash(current.disk);if(diskHash!==b.diskHash&&current.disk.toString('utf8')!==expected)throw new Error('Конфликт восстановления на диске');if(b.permissions&&(await capturePermissions(root,f.path))?.sddl!==b.permissions.sddl)throw new Error('Конфликт восстановления: права файла изменены');}
      this.checkWorkspace(version);
      const left=vscode.Uri.parse(`mango-preview:/recovery/${choice.label}/${i}/current`),right=vscode.Uri.parse(`mango-preview:/recovery/${choice.label}/${i}/before`);this.previews.set(left.toString(),current?.text||'');this.previews.set(right.toString(),b.text||'');await vscode.commands.executeCommand('vscode.diff',left,right,'Восстановление: '+f.path);
      this.checkWorkspace(version);
      if(f.operation==='rename'&&caseOnly(f.path,f.to)){const record=p.renameProgress?.[i];if(!record&&current&&await exact(root,f.path)&&hash(current.disk)===b.diskHash)continue;if(!record||record.from!==f.path||record.to!==f.to||record.digest!==b.diskHash)throw Error('Invalid staged rename journal');continue;}else if(f.operation==='rename'){await safePath(root,f.to,true);const target=vscode.Uri.file(path.join(root,f.to));const moved=await read(target);if(current&&moved||!current&&!moved)throw new Error('Конфликт состояния переименования');if(moved){if(moved.text!==b.text||hash(moved.disk)!==b.diskHash)throw new Error('Переименованный файл изменён');edit.renameFile(target,original,{overwrite:false});}}
      else if(f.operation==='create'){if(current){if(current.text!==f.content)throw new Error('Созданный файл изменён');edit.deleteFile(original);}}
      else if(!current){if(f.operation!=='delete')throw new Error('Исходный файл исчез');edit.createFile(original,{contents:Buffer.from(b.bytes,'base64'),overwrite:false});}
      else if(current.text!==b.text)edit.replace(original,new vscode.Range(current.doc.positionAt(0),current.doc.positionAt(current.text.length)),b.text);
    }
    const answer=await vscode.window.showWarningMessage('Восстановить показанный checkpoint? Посторонние файлы и Git index не изменяются.',{modal:true},'Восстановить');if(answer!=='Восстановить')return;
    if(this.root()!==root)throw new Error('Проект изменился');for(const guard of guards){await safePath(root,path.relative(root,guard.uri.fsPath).split(path.sep).join('/'),true);if(guard.missing){try{await fs.lstat(guard.uri.fsPath);throw new Error('Конфликт: файл появился');}catch(e){if(e.code!=='ENOENT')throw e;}}else{const doc=await vscode.workspace.openTextDocument(guard.uri);if(doc.version!==guard.version||doc.getText()!==guard.text||hash(await fs.readFile(guard.uri.fsPath))!==guard.diskHash)throw new Error('Конфликт: файл изменился после просмотра');}}
    this.checkWorkspace(version);
    for(const record of p.files.flatMap((f,i)=>f.operation==='rename'&&caseOnly(f.path,f.to)&&p.renameProgress?.[i]?[p.renameProgress[i]]:[]))await recoverRename(vscode,root,record,()=>this.writeJournal(choice.label,p,'recovery_required'));if(!p.files.every(f=>f.operation==='rename'&&caseOnly(f.path,f.to))&&!await vscode.workspace.applyEdit(edit))throw new Error('Редактор отклонил восстановление; журнал сохранён');await this.restoreModes(p);await this.writeJournal(choice.label,p,'recovered');this.checkWorkspace(version);this.lastOperation=null;this.state='Checkpoint восстановлен';this.publish();
  }
  core(){try{return require('./core/index.cjs');}catch{return require('../../packages/core/index.cjs');}}
  async recoverChecks(){
    this.root();const config=vscode.workspace.getConfiguration('mango');
    const executor=new (this.core().DockerExecutor)({docker:config.get('dockerPath','docker'),stateDirectory:path.join(this.context.globalStorageUri.fsPath,'checks')});
    const result=await executor.recoverOrphans();
    if(result.errors.length){this.state='Не удалось завершить '+result.errors.length+' проверок после сбоя';this.publish();}
    return result;
  }
  async reconcileBudget(){
    if(this.running)throw Error('Сначала остановите агента и дождитесь завершения запроса');
    const root=this.root(),config=vscode.workspace.getConfiguration('mango');
    const ledger=new (this.core().Ledger)(config.get('budget'),{directory:path.join(this.context.globalStorageUri.fsPath,'sessions'),sessionId:'workspace-'+hash(root).slice(0,48)});
    const preview=await ledger.reconciliation();
    if(!preview.recoverable){await vscode.window.showInformationMessage('Сверка бюджета недоступна: '+preview.reason);return;}
    const batch=preview.partCount>1;
    const prompt=batch
      ? 'Введите общую сумму USD за всё сравнение по данным провайдеров. Включите уже учтённые модели (оценка '+Number(preview.knownUsd.toFixed(8))+' USD).'
      : 'Проверьте списание в кабинете провайдера и введите фактическую сумму USD.';
    const amount=await vscode.window.showInputBox({title:'Сверка стоимости запроса '+preview.requestId,prompt:prompt+' Ноль допустим только при подтверждённом отсутствии списания.',ignoreFocusOut:true,validateInput:value=>!value.trim()||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>1000?'Введите фактическую сумму USD от 0 до 1000':undefined});
    if(amount===undefined)return;
    const note=await vscode.window.showInputBox({title:'Основание сверки',prompt:'Укажите источник и дату проверки, без секретов.',ignoreFocusOut:true,validateInput:value=>!value.trim()||value.length>500?'От 1 до 500 символов':undefined});
    if(note===undefined)return;
    const answer=await vscode.window.showWarningMessage('Зафиксировать подтверждённую стоимость '+Number(amount)+' USD '+(batch?'за всё сравнение ':'для запроса ')+preview.requestId+'? Это изменит локальный учёт бюджета.',{modal:true},'Подтвердить сверку');
    if(answer!=='Подтвердить сверку')return;
    if(this.running||this.root()!==root)throw Error('Состояние проекта изменилось');
    await ledger.reconcile({requestId:preview.requestId,lockNonce:preview.lockNonce,amountUsd:Number(amount),confirmed:true,note:this.clean(note.trim())});
    this.session=null;this.state='Бюджет сверён. Следующий запрос продолжит накопительный учёт.';this.publish();
  }
  async restoreModes(p){for(let i=0;i<p.files.length;i++){if(p.files[i].operation==='delete'&&p.before[i].mode!=null){const name=await safePath(p.root,p.files[i].path);if(process.platform==='win32')await restorePermissions(p.root,p.files[i].path,p.before[i].permissions);else await fs.chmod(name,p.before[i].mode&0o777);}}}
  async undo(){
    const version=this.workspaceVersion;
    if(this.running)throw new Error('Сначала остановите агента');const operation=this.lastOperation;if(!operation)throw new Error('Нет операции для отмены в текущем сеансе');const {id,p}=operation;if(this.root()!==p.root)throw new Error('Проект изменился');for(const after of p.after){if(!after)continue;const doc=await vscode.workspace.openTextDocument(vscode.Uri.parse(after.uri));if(doc.getText()!==after.text||doc.version!==after.version)throw new Error('Конфликт Undo: после агента файл изменён. Данные сохранены');}const edit=new vscode.WorkspaceEdit();for(let i=p.files.length-1;i>=0;i--){const f=p.files[i],b=p.before[i],uri=vscode.Uri.parse(b.uri);await safePath(p.root,f.path,true);if(f.operation==='create')edit.deleteFile(uri);else if(f.operation==='delete')edit.createFile(uri,{contents:Buffer.from(b.bytes,'base64'),overwrite:false});else if(f.operation==='rename'){if(!caseOnly(f.path,f.to))edit.renameFile(vscode.Uri.file(path.join(p.root,f.to)),uri,{overwrite:false});}else{const doc=await vscode.workspace.openTextDocument(uri);edit.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),b.text);}}
    this.checkWorkspace(version);
    for(const record of p.files.flatMap((f,i)=>f.operation==='rename'&&caseOnly(f.path,f.to)&&p.renameProgress?.[i]?[p.renameProgress[i]]:[]))await recoverRename(vscode,p.root,record,()=>this.writeJournal(id,p,'recovery_required'));if(!p.files.every(f=>f.operation==='rename'&&caseOnly(f.path,f.to))&&!await vscode.workspace.applyEdit(edit))throw new Error('Undo отклонён редактором; требуется восстановление');await this.restoreModes(p);await this.writeJournal(id,p,'undone');this.checkWorkspace(version);this.lastOperation=null;this.lastOutcome=null;this.progress=null;this.state='Изменения агента отменены';await this.save();this.publish();}
}
module.exports={activate,deactivate,Assistant};

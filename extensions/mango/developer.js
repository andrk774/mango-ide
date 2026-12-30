'use strict';
const path=require('node:path');
const {nearest,platformSpec}=require('./test-tools');
const {safePath}=require('./policy');

function builds(names){
  const markers={'pom.xml':'Maven','build.gradle':'Gradle','build.gradle.kts':'Gradle Kotlin','go.mod':'Go','go.work':'Go Workspace','package.json':'Node.js','pyproject.toml':'Python','pytest.ini':'pytest'};
  const all=new Set(names);
  return names.filter(file=>Object.hasOwn(markers,path.posix.basename(file))).map(file=>{
    const dir=path.posix.dirname(file);
    const source=['src/main/java','src/main/kotlin','src/test/java','src/test/kotlin'].filter(x=>{
      const prefix=path.posix.join(dir,x)+'/';return names.some(n=>n.startsWith(prefix));
    });
    const parent=nearest(file,all,['settings.gradle','settings.gradle.kts','go.work']);
    return {file,dir,label:markers[path.posix.basename(file)],source,parent:parent?.dir};
  });
}
function processSpec(file,python,debug=false) {
  if (/\.[cm]?[jt]s$/.test(file)) return {bin:'node',type:'node',args:[...(debug?['inspect']:[]),file],launch:{program:file}};
  if (/\.py$/.test(file)) return {bin:python,type:'debugpy',args:[...(debug?['-m','pdb']:[]),file],launch:{program:file,python}};
  if (/\.go$/.test(file)) return {bin:debug?'dlv':'go',type:'go',args:debug?['debug','.']:['run','.'],launch:{program:path.dirname(file),mode:'debug'}};
  if (/\.kt$/.test(file))return {type:'kotlin'};
  if (/\.java$/.test(file))return {bin:'java',type:'java',args:[file],launch:{mainClass:file}};
}
function kotlinMain(file,text){
  const pkg=text.match(/^\s*package\s+([\w.]+)/m)?.[1];
  const name=path.basename(file,'.kt');
  const cls=text.match(/@file:JvmName\(\s*"(\w+)"\s*\)/)?.[1]||(name.charAt(0).toUpperCase()+name.slice(1)+'Kt');
  return [pkg,cls].filter(Boolean).join('.');
}
function nativeAdapter(v,type){
  return v.extensions.all.some(e=>e.packageJSON?.contributes?.debuggers?.some(d=>d.type===type&&(d.label||d.program||d.languages)));
}
async function symbolDefinition(v,doc,cursor) {
  const defs=await v.commands.executeCommand('vscode.executeDefinitionProvider',doc.uri,cursor)||[];
  const targets=defs.map(d=>({uri:d.targetUri||d.uri,range:d.targetSelectionRange||d.targetRange||d.range}))
    .filter(t=>t.uri.scheme==='file'&&v.workspace.getWorkspaceFolder(t.uri));
  if(targets.length===1)return targets[0];
  if(!targets.length)throw Error('Языковая служба не нашла объявление в проекте');
  const entry=await v.window.showQuickPick(targets.map(t=>({label:v.workspace.asRelativePath(t.uri),description:'Строка '+(t.range.start.line+1),target:t})),{title:'Выберите объявление'});
  return entry?.target;
}
function issues(entries,level,inside) {
  const limit=({errors:0,warnings:1,all:3})[level]??1;
  const found=[];
  for(const [uri,list] of entries){
    if(uri.scheme!=='file'||!inside(uri))continue;
    for(const diagnostic of list){
      if(diagnostic.severity<=limit)found.push({uri,diagnostic});
    }
  }
  return found.sort((a,b)=>a.diagnostic.severity-b.diagnostic.severity||a.uri.fsPath.localeCompare(b.uri.fsPath)||a.diagnostic.range.start.line-b.diagnostic.range.start.line);
}
function register(v,ctx,a) {
  const explorer=require('./test-explorer').register(v,ctx,a);
  const wb=a.workbench;
  const python=()=>ctx.workspaceState.get('mango.python')||(process.platform==='win32'?'python':'python3');
  const trusted=()=>{const root=a.root();return {root,folder:v.workspace.workspaceFolders[0]};};
  async function show(pathname,line=0) {
    const {root}=trusted();
    await wb.workspace().read(pathname);
    const uri=v.Uri.file(await safePath(root,pathname));
    if(root!==a.root())throw Error('Проект изменился');
    const doc=await v.workspace.openTextDocument(uri);
    const pos=new v.Position(Math.min(line,doc.lineCount-1),0);
    return v.window.showTextDocument(doc,{selection:new v.Range(pos,pos)});
  }
  async function symbols() {
    const {root}=trusted(),map=await wb.scan();
    const options=map.files.flatMap(f=>f.symbols.map(s=>({label:s.name,description:f.path+':'+s.line,file:f.path,line:s.line})));
    if(!options.length)return v.window.showInformationMessage('В карте проекта пока нет объявлений');
    const pick=await v.window.showQuickPick(options,{matchOnDescription:true,title:'Перейти к объявлению · '+options.length+(map.partial?' · неполная карта':''),placeHolder:'Имя или путь к файлу'});
    if(pick&&root===a.root())await show(pick.file,pick.line-1);
  }
  async function environment() {
    const {root}=trusted();
    const picks=[{label:'Автоматически',description:'Python из PATH'},{label:'Выбрать файл интерпретатора…'}];
    const choice=await v.window.showQuickPick(picks,{title:'Интерпретатор Python · '+python()});
    if(!choice)return;
    let selected;
    if(choice===picks[1]){
      const files=await v.window.showOpenDialog({canSelectMany:false,canSelectFiles:true,canSelectFolders:false,defaultUri:v.Uri.file(root),openLabel:'Выбрать Python'});
      if(!files?.length||files[0].scheme!=='file')return;
      selected=files[0].fsPath;
    }
    if(root!==a.root())throw Error('Проект изменился');
    await ctx.workspaceState.update('mango.python',selected);
    await v.window.showInformationMessage('Python для запуска файлов и pytest · '+python());
  }
  async function task(label,bin,args,cwd){
    const {folder}=trusted();
    const spec=platformSpec({bin,args});
    const processTask=new v.ProcessExecution(spec.bin,spec.args,{cwd});
    const t=new v.Task({type:'mango',operation:label},folder,label,'Mango',processTask);
    t.presentationOptions={reveal:v.TaskRevealKind.Always,focus:true};
    return v.tasks.executeTask(t);
  }
  async function modules() {
    const {root}=trusted(), files=await wb.workspace(32768).list(), modules=builds(files);
    if(!modules.length)return v.window.showInformationMessage('Файлы сборки Maven, Gradle, Go, Python и Node.js не найдены');
    const pick=await v.window.showQuickPick(modules.map(m=>({label:m.label,description:m.file,detail:m.source.join(' · '),module:m})),{title:'Модули и сборка проекта',matchOnDescription:true});
    if(!pick||root!==a.root())return;
    const {file,label,dir}=pick.module;
    const commands={
      Maven:[['Собрать','mvn','package','-DskipTests'],['Тесты','mvn','test'],['Дерево зависимостей','mvn','dependency:tree']],
      Gradle:[['Собрать','gradle','assemble'],['Тесты','gradle','test'],['Зависимости','gradle','dependencies']],
      Go:[['Собрать','go','build','./...'],['Тесты','go','test','./...'],['Зависимости','go','list','-m','all']],
      'Node.js':[['Тесты Node.js','node','--test']],
      Python:[['Тесты','python','-m','pytest']]
    };
    const choices=commands[label.split(' ')[0]==='Gradle'?'Gradle':label==='pytest'?'Python':label]||[];
    const action=await v.window.showQuickPick([{label:'Открыть '+file},...choices.map(([label,bin,...args])=>({label,description:[bin,...args].join(' '),bin,args}))],{title:pick.description});
    if(!action||root!==a.root())return;
    if(!action.bin)return show(file);
    await wb.workspace().read(file);
    if(root!==a.root())return;
    return task(label+' · '+action.label,action.bin==='python'?python():action.bin,action.args,path.join(root,dir));
  }
  async function run(debug){
    const {root,folder}=trusted(), ws=wb.workspace(32768);
    const active=v.window.activeTextEditor?.document;
    let file=active?.uri.scheme==='file'?path.relative(root,active.uri.fsPath).split(path.sep).join('/'):null;
    if(!file||!processSpec(file,python())||file.startsWith('../')||path.isAbsolute(file)){
      const names=(await ws.list()).filter(n=>processSpec(n,python()));
      if(!names.length)throw Error('Выберите исходный файл JavaScript, TypeScript, Go, Python, Kotlin или Java');
      file=await v.window.showQuickPick(names,{title:debug?'Отладить файл':'Запустить файл'});
      if(!file)return;
    }
    const absolute=await safePath(root,file);
    if(v.workspace.textDocuments.some(d=>d.uri.fsPath===absolute&&d.isDirty))throw Error('Перед запуском сохраните файл');
    const saved=await ws.read(file,{overlay:false});
    if(root!==a.root())return;
    const spec=processSpec(absolute,python(),debug);
    const cwd=spec.type==='go'?path.dirname(absolute):root;
    if(spec.type==='kotlin'){
      if(!nativeAdapter(v,'kotlin'))throw Error('Для запуска Kotlin откройте «Расширения» и настройте Kotlin с адаптером отладки');
      const build=nearest(file,new Set(await ws.list()),['pom.xml','build.gradle','build.gradle.kts']);
      if(!build)throw Error('Для Kotlin откройте проект Maven или Gradle');
      const mainClass=await v.window.showInputBox({title:'Kotlin · Главный класс',value:kotlinMain(file,saved.text),
        validateInput:x=>/^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)*$/u.test(x)?undefined:'Укажите полное имя класса'});
      if(!mainClass||root!==a.root())return;
      const config={type:'kotlin',request:'launch',name:'Mango · '+file,projectRoot:path.join(root,build.dir),mainClass};
      if(!await v.debug.startDebugging(folder,config,{noDebug:!debug}))throw Error('Проверьте адаптер отладки Kotlin и настройки JDK');
      return;
    }
    if(debug&&nativeAdapter(v,spec.type)){
      const config={type:spec.type,request:'launch',name:'Mango · '+file,cwd,...spec.launch};
      if(!await v.debug.startDebugging(folder,config))throw Error('Отладчик не запустился. Проверьте конфигурацию запуска');
      return;
    }
    if(debug&&spec.type==='java')return v.window.showInformationMessage('Для отладки Java установите совместимый отладчик JVM и языковую службу Java');
    return task((debug?'Отладка · ':'Запуск · ')+file,spec.bin,spec.args,cwd);
  }
  async function inspections(){
    const {folder,root}=trusted(),cfg=v.workspace.getConfiguration('mango',folder.uri);
    const levels={errors:'Только ошибки',warnings:'Ошибки и предупреждения',all:'Все замечания'};
    const current=cfg.get('inspections','warnings');
    const values=issues(v.languages.getDiagnostics(),current,u=>v.workspace.getWorkspaceFolder(u)?.uri.fsPath===root);
    const choices=[{label:'Изменить фильтр проекта',description:levels[current]},...values.map(x=>({
      label:['Ошибка','Предупреждение','Информация','Подсказка'][x.diagnostic.severity]+' · '+a.clean(x.diagnostic.message).slice(0,240),
      description:v.workspace.asRelativePath(x.uri)+':'+(x.diagnostic.range.start.line+1),
      detail:x.diagnostic.source,item:x
    }))];
    const pick=await v.window.showQuickPick(choices,{title:'Замечания языковых служб · '+values.length,matchOnDescription:true,matchOnDetail:true});
    if(!pick||root!==a.root())return;
    if(!pick.item){
      const level=await v.window.showQuickPick(Object.entries(levels).map(([value,label])=>({label,value})),{title:'Сохранить фильтр Mango в настройках проекта'});
      if(level&&a.root()===root)await cfg.update('inspections',level.value,v.ConfigurationTarget.Workspace);
      return level?inspections():undefined;
    }
    const editor=await v.window.showTextDocument(pick.item.uri,{selection:pick.item.diagnostic.range});
    if(editor===v.window.activeTextEditor)await v.commands.executeCommand('editor.action.quickFix');
  }
  const actions={
    ...require('./structural').actions(v,a),
    inspections,quickFix:()=>v.commands.executeCommand('editor.action.quickFix'),
    newProject:()=>require('./project-templates').wizard(v),
    renameDefinition:async()=>{
      const source=v.window.activeTextEditor;
      if(!source||!v.workspace.isTrusted)return;
      const version=source.document.version;
      const target=await symbolDefinition(v,source.document,source.selection.active);
      if(!target||source.document.version!==version||!v.workspace.isTrusted)return;
      const editor=await v.window.showTextDocument(target.uri,{selection:target.range});
      if(v.window.activeTextEditor===editor)await v.commands.executeCommand('editor.action.rename');
    },
    rename:()=>v.commands.executeCommand('editor.action.rename'),
    refactor:()=>v.commands.executeCommand('editor.action.refactor'),
    symbols,modules,python:environment,run:()=>run(false),debug:()=>run(true),
    test:()=>explorer.pick(),coverage:()=>explorer.pick(true),
    tests:async()=>{trusted();await explorer.refresh();await v.commands.executeCommand('workbench.view.testing');},
    configurations:()=>v.commands.executeCommand('workbench.action.debug.selectandstart'),
    problems:()=>v.commands.executeCommand('workbench.actions.view.problems')
  };
  for(const [id,action] of Object.entries(actions)){
    ctx.subscriptions.push(v.commands.registerCommand('mango.dev.'+id,async()=>{
      try{return await action();}catch(e){v.window.showErrorMessage(a.clean(e.message));}
    }));
  }
  return explorer;
}
module.exports={register,builds,processSpec,kotlinMain,nativeAdapter,symbolDefinition,issues};

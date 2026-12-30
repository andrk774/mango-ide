'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {safePath} = require('./policy');

const maxBytes = 512 * 1024, maxHits = 500;
const languages = new Map(Object.entries({
  javascript:'javascript', javascriptreact:'jsx', typescript:'typescript', typescriptreact:'tsx',
  python:'python', go:'go', java:'java', kotlin:'kotlin', rust:'rust', ruby:'ruby', php:'php',
  swift:'swift', c:'c', cpp:'cpp', csharp:'csharp', lua:'lua', yaml:'yaml',
  html:'html', css:'css', json:'json', shellscript:'bash'
}));
const tools = {
  ast: {name:'ast-grep', key:'astGrepPath'},
  diff: {name:'difft', key:'difftasticPath'}
};

function inside(root,file) {
  const relative=path.relative(root,file);
  return !path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
}

// Never resolve the Unix group utility "sg", shell wrappers or project-local
// executables. Only the user's machine setting can override an installed CLI.
async function executable(tool,root,setting,dirs=process.env.PATH||'') {
  const {name,key}=tools[tool];
  const binary=process.platform==='win32'?name+'.exe':name;
  const candidates=setting?[setting]:dirs.split(path.delimiter)
    .map(dir=>dir.replace(/^"(.*)"$/,'$1')).filter(dir=>path.isAbsolute(dir)).map(dir=>path.join(dir,binary));
  const base=await fs.realpath(root);
  for(const file of candidates) {
    if(typeof file!=='string'||!path.isAbsolute(file)||/[\r\n\0]/.test(file)||inside(root,file))continue;
    try {
      const actual=await fs.realpath(file);
      if(inside(base,actual)||!((await fs.stat(actual)).isFile()))continue;
      if(process.platform==='win32'&&path.extname(actual).toLowerCase()!=='.exe')continue;
      await fs.access(actual,fs.constants.X_OK);
      return actual;
    } catch {}
  }
  throw Error('Не найден '+binary+'. Установите утилиту и укажите абсолютный путь в mango.'+key+'.');
}

function run(bin,args,input,allowEmpty=false) {
  return new Promise((resolve,reject)=>{
    const options={cwd:path.dirname(bin),shell:false,windowsHide:true,timeout:15000,
      maxBuffer:4*1024*1024,encoding:'utf8',env:{
        SystemRoot:process.env.SystemRoot,LANG:'C.UTF-8',NO_COLOR:'1',RAYON_NUM_THREADS:'2'
      }};
    const child=execFile(bin,args,options,(error,out)=>{
      if(!error||allowEmpty&&error.code===1&&out.trim()==='[]')return resolve(out);
      if(error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return reject(Error('Слишком много результатов. Уточните шаблон.'));
      if(error.killed)return reject(Error('Превышено время локальной проверки.'));
      // Neither the command line nor stderr should leak source text into logs.
      reject(Error('Не удалось выполнить '+path.basename(bin)+'. Проверьте версию утилиты, язык и шаблон.'));
    });
    child.stdin.on('error',err=>{if(err.code!=='EPIPE')reject(Error('Не удалось передать документ.'))});
    child.stdin.end(input);
  });
}

function bounded(text) {
  if(typeof text!=='string'||text.includes('\0')||Buffer.byteLength(text)>maxBytes)
    throw Error('Нужен текстовый файл до 512 КиБ.');
}

// ast-grep reports UTF-8 bytes. VS Code's positionAt expects UTF-16 offsets.
// Validate the captured bytes before computing even a preview, never use a
// tool-provided pathname and reject ambiguous overlapping rewrites.
function decode(text,output,rewrite) {
  bounded(text);
  const invalid=()=>Error('Некорректный ответ ast-grep. Изменения не применены.');
  if(typeof output!=='string'||Buffer.byteLength(output)>4*1024*1024)throw invalid();
  let results;
  try{results=JSON.parse(output);}catch{throw invalid();}
  const bytes=Buffer.from(text),eol=text.includes('\r\n')?'\r\n':'\n';
  if(!Array.isArray(results)||results.length>maxHits)throw Error('Уточните запрос до 500 совпадений.');
  let offset=0,units=0;
  const hits=results.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw invalid();
    const {start,end}=row.range?.byteOffset||{};
    const span=row.replacementOffsets;
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>bytes.length||
      typeof row.text!=='string'||!Buffer.from(row.text).equals(bytes.subarray(start,end))||
      (rewrite&&(typeof row.replacement!=='string'||span?.start!==start||span?.end!==end)))
      throw Error('Результат ast-grep не совпадает с текстом документа.');
    return {start,end,text:row.text,replacement:row.replacement};
  }).sort((a,b)=>a.start-b.start);
  let proposed='',cursor=0;
  for(const hit of hits){
    if(hit.start<offset){
      if(rewrite)throw Error('Совпадения пересекаются. Уточните шаблон замены.');
      offset=0;units=0;
    }
    units+=bytes.toString('utf8',offset,hit.start).length;
    offset=hit.end;
    hit.start=units;
    units+=hit.text.length;hit.end=units;
    if(rewrite){
      hit.replacement=hit.replacement.replace(/\r?\n/g,eol);
      proposed+=text.slice(cursor,hit.start)+hit.replacement;
      cursor=hit.end;
    }
  }
  if(rewrite)proposed+=text.slice(cursor);
  if(rewrite)bounded(proposed);
  return {hits,proposed};
}

async function query(bin,language,text,pattern,replacement) {
  bounded(text);
  const lang=languages.get(language);
  if(!lang)throw Error('Выберите поддерживаемый язык документа для ast-grep.');
  const rewrite=replacement!==undefined;
  if(!pattern.trim()||[pattern,replacement??''].some(x=>x.length>4096||x.includes('\0')))
    throw Error('Введите шаблон и замену длиной до 4096 символов.');
  const args=['run','--stdin','--lang',lang,'--json=compact','--pattern='+pattern];
  if(rewrite)args.push('--rewrite='+replacement);
  return decode(text,await run(bin,args,text,true),rewrite);
}

async function compare(bin,file,text) {
  bounded(text);
  const output=await run(bin,['--color','never','--display','side-by-side-show-both','--width','112','--',file,'-'],text);
  return output.replaceAll(file,path.basename(file));
}

async function checkedFile(root,uri) {
  if(!uri||uri.scheme!=='file'||!inside(root,uri.fsPath))throw Error('Выберите файл в текущем проекте.');
  const name=path.relative(root,uri.fsPath).split(path.sep).join('/');
  const file=await safePath(root,name),stat=await fs.stat(file);
  if(!stat.isFile()||stat.size>maxBytes)throw Error('Нужен обычный файл до 512 КиБ.');
  return {file,name};
}

function actions(v,assistant,cli={executable,query,compare}) {
  const previewKeys=[];
  function preview(text,side,suffix) {
    const uri=v.Uri.parse('mango-preview:/syntax/'+randomUUID()+'/'+side+suffix);
    assistant.previews.set(uri.toString(),text);
    previewKeys.push(uri.toString());
    while(previewKeys.length>12)assistant.previews.delete(previewKeys.shift());
    return uri;
  }
  async function execute(kind) {
    const editor=v.window.activeTextEditor,doc=editor?.document;
    if(!v.workspace.isTrusted)throw Error('Подтвердите доверие к проекту.');
    const root=assistant.root();
    if(!doc||doc.uri.scheme!=='file')throw Error('Откройте файл проекта в редакторе.');
    const uri=doc.uri,version=doc.version,text=doc.getText();
    bounded(text);
    const {name}=await checkedFile(root,uri);
    const verify=()=>{
      if(!v.workspace.isTrusted||assistant.root()!==root||doc.isClosed||doc.version!==version||
        doc.uri.toString()!==uri.toString()||doc.getText()!==text)
        throw Error('Документ или проект изменился. Повторите команду.');
    };
    const tool=kind==='diff'?'diff':'ast';
    const setting=v.workspace.getConfiguration('mango').inspect(tools[tool].key)?.globalValue;
    const bin=await cli.executable(tool,root,setting);
    verify();
    if(kind==='diff'){
      const pick=await v.window.showQuickPick([
        {label:'Сохранённая версия',description:name,disk:true},
        {label:'Другой файл проекта…',disk:false}
      ],{title:'Difftastic · с чем сравнить открытый документ?'});
      if(!pick)return;
      const other=pick.disk?uri:(await v.window.showOpenDialog({defaultUri:v.Uri.file(root),
        canSelectMany:false,canSelectFiles:true,canSelectFolders:false,openLabel:'Сравнить'}))?.[0];
      if(!other)return;
      const base=await checkedFile(root,other);
      verify();
      const result=await cli.compare(bin,base.file,text);
      verify();
      const report=preview('Difftastic\nСлева · '+base.name+' (диск)\nСправа · '+name+' (редактор)\n\n'+result,'comparison','.txt');
      return v.window.showTextDocument(report,{preview:true});
    }
    const pattern=await v.window.showInputBox({title:'ast-grep · '+name,prompt:'Шаблон кода. $A обозначает один узел, $$$ARGS — список аргументов.',
      placeHolder:'console.log($$$ARGS)',value:editor.selection.isEmpty?'':doc.getText(editor.selection).slice(0,4096)});
    if(!pattern)return;
    let replacement;
    if(kind==='replace'){
      replacement=await v.window.showInputBox({title:'ast-grep · замена',prompt:'Используйте переменные шаблона. Пустая строка удалит совпадения.',
        placeHolder:'logger.info($$$ARGS)'});
      if(replacement===undefined)return;
    }
    verify();
    await checkedFile(root,uri);
    verify();
    const {hits,proposed}=await cli.query(bin,doc.languageId,text,pattern,replacement);
    verify();
    if(!hits.length)return v.window.showInformationMessage('Совпадений нет.');
    if(kind==='search'){
      const entries=hits.map(hit=>{
        const pos=doc.positionAt(hit.start);
        return {label:(pos.line+1)+':'+(pos.character+1),description:hit.text.replace(/\s+/g,' ').slice(0,160),
          range:new v.Range(pos,doc.positionAt(hit.end))};
      });
      const pick=await v.window.showQuickPick(entries,{title:'ast-grep · найдено '+hits.length,matchOnDescription:true});
      if(!pick)return;
      verify();
      return v.window.showTextDocument(doc,{selection:pick.range});
    }
    if(text===proposed)return v.window.showInformationMessage('Замена не изменит документ.');
    const suffix=/^\.[a-z0-9]{1,12}$/i.test(path.extname(name))?path.extname(name):'.txt';
    const before=preview(text,'before',suffix),after=preview(proposed,'after',suffix);
    await v.commands.executeCommand('vscode.diff',before,after,'ast-grep · '+name+' · замен '+hits.length,{preview:true});
    const ok=await v.window.showInformationMessage('Применить замены ('+hits.length+') в '+name+'? Файл останется открытым без сохранения.','Применить','Отмена');
    if(ok!=='Применить')return;
    await checkedFile(root,uri);
    verify();
    const edit=new v.WorkspaceEdit();
    for(const hit of hits)edit.replace(uri,new v.Range(doc.positionAt(hit.start),doc.positionAt(hit.end)),hit.replacement);
    if(!await v.workspace.applyEdit(edit))throw Error('Редактор не применил замену. Проверьте файл.');
    return v.window.showTextDocument(doc);
  }
  // Hold one operation through preview and approval. Never queue stale edits.
  let active=false;
  async function guarded(kind) {
    if(active)throw Error('Уже выполняется структурная операция. Завершите её перед следующей.');
    active=true;
    try{return await execute(kind);}finally{active=false;}
  }
  return {syntaxSearch:()=>guarded('search'),syntaxReplace:()=>guarded('replace'),structuralDiff:()=>guarded('diff')};
}
module.exports={actions,query,compare,decode,executable,checkedFile};

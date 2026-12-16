'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {escape}=require('./tool-view');
const entries=require('./tool-catalog');
const prerequisites={
  'vscjava.vscode-java-debug':['redhat.java'],
  'ms-python.debugpy':['ms-python.python']
};
function platform(){
  if(process.platform==='linux'&&require('node:fs').existsSync('/etc/alpine-release'))return 'alpine-'+process.arch;
  return process.platform+'-'+process.arch;
}
function packageFor(item,os=platform()){
  const build=item.builds[os]||item.builds.universal;
  if(!build)throw Error('Нет проверенной сборки для '+os);
  return {...build,url:'https://open-vsx.org/api/'+item.id.replace('.','/')+'/'+build.file};
}
async function download(spec,file,signal,transport=fetch){
  let url=new URL(spec.url),res;
  for(let i=0;i<=3;i++){
    if(url.protocol!=='https:'||!['open-vsx.org','openvsx.eclipsecontent.org'].includes(url.host)||url.username||url.password)
      throw Error('Неизвестный адрес загрузки');
    res=await transport(url,{signal,redirect:'manual'});
    if(res.status===200)break;
    const location=res.headers.get('location');await res.body?.cancel();
    if(res.status<300||res.status>=400||!location)throw Error('Open VSX вернул HTTP '+res.status);
    url=new URL(location,url);
  }
  if(res.status!==200||!res.body)throw Error('Не удалось получить пакет расширения');
  const digest=crypto.createHash('sha256'),fd=await fs.open(file,'wx',0o600);
  let size=0;
  try{
    for await(const chunk of res.body){
      signal.throwIfAborted();size+=chunk.length;
      if(size>350*1024*1024)throw Error('Размер пакета превышает 350 МиБ');
      digest.update(chunk);await fd.writeFile(chunk);
    }
  }finally{await fd.close();}
  if(digest.digest('hex')!==spec.sha256)throw Error('Контрольная сумма VSIX не совпадает. Установка отменена');
}
function register(v,ctx,view){
  const current=id=>v.extensions.getExtension(id)?.packageJSON.version;
  async function install(item){
    const deps=(prerequisites[item.id]||[]).filter(id=>!current(id));
    if(deps.length)throw Error('Сначала установите '+deps.join(', '));
    const spec=packageFor(item);
    const yes=await v.window.showWarningMessage('Установить '+item.id+' '+item.version+' из Open VSX?',{
      modal:true,detail:'Расширение получает доступ к файлам и запуску программ. Изучите лицензию и сведения об издателе. Некоторые расширения дополнительно скачивают языковые серверы.'},'Установить');
    if(yes!=='Установить'||!v.workspace.isTrusted)return;
    await v.window.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:'Загрузка '+item.label},async(_,token)=>{
      const dir=ctx.globalStorageUri.fsPath;
      await fs.mkdir(dir,{recursive:true});
      const file=path.join(dir,crypto.randomUUID()+'.vsix');
      const controller=new AbortController(),listener=token.onCancellationRequested(()=>controller.abort());
      try{
        await download(spec,file,AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]));
        if(token.isCancellationRequested||!v.workspace.isTrusted)return;
        await v.commands.executeCommand('workbench.extensions.installExtension',v.Uri.file(file));
        v.window.showInformationMessage('Установка завершена. Если команды не появились, перезагрузите окно.');
      } finally {listener.dispose();await fs.unlink(file).catch(()=>{});}
    });
  }
  function catalog(){
    const cards=entries.map((x,i)=>{
      const installed=current(x.id);
      return '<article><small>'+escape(x.id)+'</small><h2>'+escape(x.label)+'</h2><p>'+escape(x.description)+'</p><div class="metrics">'+
        (installed?'Установлено · '+escape(installed):'Версия '+escape(x.version))+'</div><div class="controls">'+
        (installed?'':'<button class="primary" data-do="install" data-id="'+i+'">Установить</button>')+
        '<button data-do="info" data-id="'+i+'">Описание и лицензия</button></div></article>';
    }).join('');
    view.show('catalog','Расширения','Подборка Mango · Open VSX · Проверка SHA-256',['refresh','installed'],'<div class="cards">'+cards+'</div>',async(action,id)=>{
      if(action==='refresh')return catalog();
      if(action==='installed')return v.commands.executeCommand('workbench.extensions.action.showInstalledExtensions');
      if(!Number.isInteger(id)||!entries[id])return;
      const item=entries[id];
      if(action==='info')return v.env.openExternal(v.Uri.parse('https://open-vsx.org/extension/'+item.id.replace('.','/')));
      if(action==='install'){await install(item);catalog();}
    });
  }
  return {catalog};
}
module.exports={register,download,packageFor};

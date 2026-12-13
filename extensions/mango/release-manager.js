'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const releasesUrl='https://api.github.com/repos/andrk774/mango-ide/releases?per_page=20';
function assetUrl(value){const u=new URL(value);if(u.protocol!=='https:'||u.hostname!=='github.com'||u.username||u.password||u.search||u.hash||!u.pathname.startsWith('/andrk774/mango-ide/releases/download/'))throw Error('Неизвестный источник пакета');return u.href;}
async function download(asset,directory,{fetch:transport=globalThis.fetch}={}){
  const url=assetUrl(asset.browser_download_url);
  if(!/^sha256:[a-f0-9]{64}$/i.test(asset.digest||''))throw Error('GitHub не предоставляет SHA256 этого файла. Используйте опубликованные контрольные суммы и ручную проверку.');
  if(!/^[A-Za-z0-9_.-]+$/.test(asset.name)||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>1024*1024*1024)throw Error('Неподдерживаемый пакет');
  await fs.mkdir(directory,{recursive:true,mode:0o700});const target=path.join(directory,asset.name),temp=target+'.'+crypto.randomUUID()+'.part';
  const response=await transport(url,{signal:AbortSignal.timeout(300000)});if(!response.ok||!response.body)throw Error('Загрузка: HTTP '+response.status);
  const hash=crypto.createHash('sha256'),handle=await fs.open(temp,'wx',0o600);let size=0;
  try{
    for await(const chunk of response.body){size+=chunk.byteLength;if(size>asset.size)throw Error('Размер пакета не совпадает');hash.update(chunk);await handle.writeFile(chunk);}
    if(size!==asset.size||'sha256:'+hash.digest('hex')!==asset.digest.toLowerCase())throw Error('SHA256 или размер пакета не совпадает');
    await handle.sync();await handle.close();await fs.rename(temp,target);return target;
  }catch(e){await handle.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});throw e;}
}
async function open(v,context){
  const action=await v.window.showQuickPick(['Версии: обновление или откат','Portable: обновить с автоматическим откатом','Portable: вернуть предыдущую версию','Экспортировать профиль перед обновлением','Импортировать сохранённый профиль'],{title:'Обновления и сохранение настроек'});if(!action)return;
  if(action==='Portable: вернуть предыдущую версию')return require('./portable-update-ui').rollback(v,context);
  const portable=action==='Portable: обновить с автоматическим откатом';
  if(action!=='Версии: обновление или откат'&&!portable){const command=action.startsWith('Экспортировать')?'workbench.profiles.actions.exportProfile':'workbench.profiles.actions.importProfile';if(!(await v.commands.getCommands()).includes(command))throw Error('Команда профилей недоступна в этой сборке. Откройте меню профилей редактора.');return v.commands.executeCommand(command);}
  const response=await fetch(releasesUrl,{redirect:'error',headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('GitHub Releases: HTTP '+response.status);
  const releases=await response.json();if(!Array.isArray(releases))throw Error('Некорректный список выпусков');
  const release=await v.window.showQuickPick(releases.filter(r=>!r.draft).map(r=>({label:r.tag_name,description:(r.prerelease?'Предварительный · ':'')+(r.published_at||''),release:r})),{title:'Версия Mango IDE: обновление или возврат к прежнему выпуску'});if(!release)return;
  const platform={win32:/\.(exe|zip)$/i,linux:/\.(deb|tar\.gz)$/i,darwin:/\.(dmg|zip)$/i}[process.platform];
  const selected=await v.window.showQuickPick(release.release.assets.filter(a=>platform?.test(a.name)&&(!portable||/\.(zip|tar\.gz)$/i.test(a.name))).map(asset=>({label:asset.name,description:Math.ceil(asset.size/1024/1024)+' МиБ · '+(asset.digest?'SHA256 доступен':'ручная проверка'),asset})),{title:'Пакет для '+process.platform});if(!selected)return;
  const choice=await v.window.showInformationMessage('Перед сменой версии сохраните файлы и экспортируйте профиль. Пакеты пока не подписаны. Загрузка сама по себе не устанавливает обновление.','Скачать с проверкой SHA256','Открыть выпуск');
  if(choice==='Открыть выпуск')return v.env.openExternal(v.Uri.parse('https://github.com/andrk774/mango-ide/releases/tag/'+encodeURIComponent(release.release.tag_name)));
  if(choice!=='Скачать с проверкой SHA256')return;
  const directory=path.join(context.globalStorageUri.fsPath,'downloads',crypto.createHash('sha256').update(release.release.tag_name).digest('hex').slice(0,16));
  const file=await v.window.withProgress({location:v.ProgressLocation.Notification,title:'Загрузка и проверка Mango IDE'},()=>download(selected.asset,directory));
  if(portable)return require('./portable-update-ui').prepare(v,context,file,selected.asset.digest.slice(7).toLowerCase());
  await v.commands.executeCommand('revealFileInOS',v.Uri.file(file));
  await v.window.showInformationMessage('SHA256 проверен. Закройте Mango IDE перед установкой. Для portable сохраните каталог data; для возврата выберите предыдущий выпуск. Настройки и файлы автоматически не заменялись.');
}
module.exports={assetUrl,download,open};

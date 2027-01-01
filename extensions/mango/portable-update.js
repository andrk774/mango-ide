'use strict';
const fs=require('node:fs/promises'),nativeFs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pipeline}=require('node:stream/promises'),{execFile}=require('node:child_process');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const exists=async name=>{try{await fs.lstat(name);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function atomic(file,value){const temp=file+'.'+crypto.randomUUID()+'.tmp';const h=await fs.open(temp,'wx',0o600);try{await h.writeFile(JSON.stringify(value,null,2));await h.sync();}finally{await h.close();}await fs.rename(temp,file);}
function archivePath(name){if(typeof name!=='string'||!name||name.length>1500||/[\\:\x00-\x1f]/.test(name)||name.startsWith('/')||name.split('/').some(p=>p==='..'))throw Error('Некорректный путь пакета');return name.replace(/^\.\//,'');}
async function digestFile(file){const h=crypto.createHash('sha256');for await(const chunk of nativeFs.createReadStream(file))h.update(chunk);return h.digest('hex');}
async function unpack(file,destination,expected){
 if(!/^[a-f0-9]{64}$/.test(expected)||await digestFile(file)!==expected)throw Error('SHA256 пакета не совпадает');
 await fs.mkdir(destination,{recursive:false,mode:0o700});let count=0,size=0;
 const inspect=(name,length,type)=>{archivePath(name);if(!['file','directory'].includes(type))throw Error('Пакет содержит неподдерживаемые ссылки или специальные файлы');if(++count>100000||(size+=length)>3*1024**3)throw Error('Пакет превышает лимит распаковки');};
 if(file.toLowerCase().endsWith('.zip')){
  // .NET ZIP archives use Windows separators. yauzl normalizes them before
  // validating names; archivePath then validates the same normalized path.
  const yauzl=require('yauzl');await new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true,validateEntrySizes:true,strictFileNames:false},(error,zip)=>{
   if(error)return reject(error);let ended=false;const fail=e=>{if(ended)return;ended=true;zip.close();reject(e);};zip.on('error',fail);zip.on('end',()=>{if(!ended){ended=true;resolve();}});
   zip.on('entry',entry=>{(async()=>{const mode=entry.externalFileAttributes>>>16,type=entry.fileName.endsWith('/')?'directory':(mode&0o170000)===0o120000?'link':'file';inspect(entry.fileName,entry.uncompressedSize,type);const target=path.join(destination,archivePath(entry.fileName));if(type==='directory')await fs.mkdir(target,{recursive:true,mode:0o700});else{await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});const stream=await new Promise((ok,no)=>zip.openReadStream(entry,(e,s)=>e?no(e):ok(s)));await pipeline(stream,nativeFs.createWriteStream(target,{flags:'wx',mode:mode&0o777||0o600}));}zip.readEntry();})().catch(fail);});zip.readEntry();
  }));
 }else if(file.toLowerCase().endsWith('.tar.gz')){
  const tar=require('tar');let invalid;await tar.t({file,strict:true,onReadEntry:entry=>{try{inspect(entry.path,entry.size,entry.type==='Directory'?'directory':entry.type==='File'?'file':entry.type);}catch(e){invalid=e;}}});if(invalid)throw invalid;
  await tar.x({file,cwd:destination,strict:true,preservePaths:false,filter:(name,entry)=>{archivePath(name);return ['File','Directory'].includes(entry.type);}});
 }else throw Error('Portable-обновление поддерживает ZIP и TAR.GZ');
 // Windows archives have no wrapper; Linux packages contain one application directory.
 if(await exists(path.join(destination,'resources/app/product.json')))return destination;
 const entries=await fs.readdir(destination,{withFileTypes:true});if(entries.length===1&&entries[0].isDirectory()&&await exists(path.join(destination,entries[0].name,'resources/app/product.json')))return path.join(destination,entries[0].name);
 throw Error('В пакете не найдена структура Mango IDE');
}
async function product(directory){
 const st=await fs.lstat(directory);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Нужен обычный каталог приложения');
 const p=JSON.parse(await fs.readFile(path.join(directory,'resources/app/product.json'),'utf8'));
 if(p.nameShort!=='Mango IDE'||typeof p.mangoVersion!=='string'||!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(p.mangoVersion))throw Error('Каталог не является выпуском Mango IDE');return p;
}
async function health(directory){
 const p=await product(directory),binary=path.join(directory,process.platform==='win32'?p.nameShort+'.exe':p.applicationName);
 const env={...process.env};for(const key of Object.keys(env))if(/^VSCODE_/i.test(key)||key.toUpperCase()==='NODE_OPTIONS')delete env[key];env.ELECTRON_RUN_AS_NODE='1';
 const output=await new Promise((resolve,reject)=>execFile(binary,[path.join(directory,'resources/app/out/cli.js'),'--version'],{env,timeout:30000,maxBuffer:32000,windowsHide:true},(error,stdout)=>error?reject(Error('Новая версия не прошла запуск CLI')):resolve(stdout)));
 if(!/\d+\.\d+\.\d+/.test(output))throw Error('CLI не подтвердил запуск');return {mangoVersion:p.mangoVersion,cli:output.trim().slice(0,1000)};
}
async function inventory(directory){
 const rows=[];let count=0;async function walk(folder){for(const entry of await fs.readdir(folder,{withFileTypes:true})){const name=path.relative(directory,path.join(folder,entry.name)).split(path.sep).join('/');if(name==='data')continue;if(++count>100000)throw Error('Слишком много файлов приложения');if(entry.isSymbolicLink())throw Error('Ссылки в приложении не поддерживаются');if(entry.isDirectory())await walk(path.join(folder,entry.name));else if(entry.isFile())rows.push([name,await digestFile(path.join(folder,entry.name))]);else throw Error('Специальные файлы приложения не поддерживаются');}}
 await walk(directory);rows.sort((a,b)=>a[0].localeCompare(b[0]));return hash(JSON.stringify(rows));
}
async function paths(journal){
 const record=JSON.parse(await fs.readFile(journal,'utf8')),work=path.dirname(path.resolve(journal)),parent=path.dirname(work),installation=path.resolve(record.installation||'');
 if(record.version!==1||!/^[-a-f0-9]{36}$/.test(record.id)||path.basename(work)!=='.mango-update-'+record.id||path.dirname(installation)!==parent||installation===work||path.basename(journal)!=='transaction.json')throw Error('Некорректный журнал обновления');
 return {record,work,parent,installation,previous:path.join(work,'previous'),candidate:path.join(work,'candidate'),rejected:path.join(work,'rejected'),lock:path.join(parent,'.mango-update.lock'),journal};
}
// A recently closed CLI can temporarily keep a Windows directory busy.
// Retry only failed moves. Never remove a destination to force a rename.
async function moveDirectory(from,to){
 const delays=[80,160,320,640,1000,1000,1500,2000];
 for(let attempt=0;;attempt++){
  if(await exists(to))throw Object.assign(Error('Каталог назначения уже существует'),{code:'EEXIST'});
  try{await fs.rename(from,to);return;}
  catch(error){
   if(attempt>=delays.length||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
   await new Promise(resolve=>setTimeout(resolve,delays[attempt]));
  }
 }
}
async function restore(p){
 if(!await exists(p.previous))throw Error('Предыдущая версия недоступна; исходные каталоги сохранены');
 if(await inventory(p.previous)!==p.record.previousHash)throw Error('Предыдущая версия изменена после резервирования');
 if(await exists(p.installation)){if(await inventory(p.installation)!==p.record.candidateHash)throw Error('Установленные файлы изменены; автоматический откат остановлен');if(await exists(p.rejected))throw Error('Каталог отклонённой версии уже существует');await moveDirectory(p.installation,p.rejected);}
 for(const folder of [p.rejected,p.candidate])if(await exists(path.join(folder,'data'))&&!await exists(path.join(p.previous,'data')))await moveDirectory(path.join(folder,'data'),path.join(p.previous,'data'));
 await moveDirectory(p.previous,p.installation);p.record.state='rolled_back';p.record.updatedAt=new Date().toISOString();await atomic(p.journal,p.record);return p.record;
}
async function prepare({installation,archive,sha256}){
 installation=path.resolve(installation);await product(installation);const data=path.join(installation,'data');if(!await exists(data)||(await fs.lstat(data)).isSymbolicLink())throw Error('Нужна portable-установка с обычным каталогом data');
 const id=crypto.randomUUID(),work=path.join(path.dirname(installation),'.mango-update-'+id);await fs.mkdir(work,{mode:0o700});const extracted=await unpack(archive,path.join(work,'unpacked'),sha256);await product(extracted);
 if(await exists(path.join(extracted,'data'))&&(await fs.readdir(path.join(extracted,'data'))).length)throw Error('Пакет содержит чужой профиль');
 const candidate=path.join(work,'candidate');await moveDirectory(extracted,candidate);
 const record={version:1,id,installation,archiveSha256:sha256,previousVersion:(await product(installation)).mangoVersion,candidateVersion:(await product(candidate)).mangoVersion,previousHash:await inventory(installation),candidateHash:await inventory(candidate),state:'prepared',createdAt:new Date().toISOString()};
 const journal=path.join(work,'transaction.json');await atomic(journal,record);return {journal,...record};
}
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
async function lock(p,recover=false){
 if(recover&&await exists(p.lock)){const owner=JSON.parse(await fs.readFile(p.lock,'utf8'));if(owner.id!==p.record.id||!Number.isInteger(owner.pid)||alive(owner.pid))throw Error('Обновление выполняется другим процессом');await fs.unlink(p.lock);}
 const h=await fs.open(p.lock,'wx',0o600);
 try{await h.writeFile(JSON.stringify({id:p.record.id,pid:process.pid}));}
 catch(error){await h.close();await fs.unlink(p.lock);throw error;}
 // Preserve the recovery marker for an interrupted transaction, never its file handle.
 return async terminal=>{await h.close();if(terminal)await fs.unlink(p.lock);};
}
async function apply(journal,{probe=health,afterPhase=async()=>{}}={}){
 const p=await paths(journal);if(p.record.state!=='prepared')throw Error('Обновление уже запускалось; используйте восстановление');const unlock=await lock(p);let terminal=false;
 try{
  if(await inventory(p.installation)!==p.record.previousHash||await inventory(p.candidate)!==p.record.candidateHash)throw Error('Файлы приложения изменились после подготовки');
  await fs.cp(path.join(p.installation,'data'),path.join(p.work,'profile-before'),{recursive:true,errorOnExist:true,force:false,dereference:false,preserveTimestamps:true});
  p.record.state='profile_backed_up';await atomic(journal,p.record);await afterPhase(p.record.state);
  await moveDirectory(p.installation,p.previous);p.record.state='previous_saved';await atomic(journal,p.record);await afterPhase(p.record.state);
  if(await exists(path.join(p.candidate,'data')))await fs.rmdir(path.join(p.candidate,'data'));
  await moveDirectory(path.join(p.previous,'data'),path.join(p.candidate,'data'));p.record.state='profile_moved';await atomic(journal,p.record);await afterPhase(p.record.state);
  await moveDirectory(p.candidate,p.installation);p.record.state='candidate_installed';await atomic(journal,p.record);await afterPhase(p.record.state);
  p.record.health=await probe(p.installation);p.record.state='installed';p.record.updatedAt=new Date().toISOString();await atomic(journal,p.record);terminal=true;return p.record;
 }catch(error){
  if(await exists(p.previous)){try{await restore(p);terminal=true;}catch{throw Error('Обновление прервано; автоматическое восстановление не завершено. Сохранён журнал: '+journal);}}
  else terminal=true;
  throw Error('Обновление не применено: '+error.message+(p.record.state==='rolled_back'?'. Предыдущая версия восстановлена.':''));
 }finally{await unlock(terminal);}
}
async function rollback(journal,{probe=health,recover=false}={}){
 const p=await paths(journal);if(!['installed','previous_saved','profile_moved','candidate_installed','profile_backed_up',...(recover?['prepared']:[])].includes(p.record.state))throw Error('Нет обновления для отката');const unlock=await lock(p,recover);let terminal=false;
 try{if(!await exists(p.previous)&&await exists(p.installation)){p.record.state='aborted';await atomic(journal,p.record);terminal=true;return p.record;}await restore(p);terminal=true;p.record.health=await probe(p.installation);await atomic(journal,p.record);return p.record;}finally{await unlock(terminal);}
}
async function waitForExit(pid,timeout=300000){if(!Number.isInteger(pid)||pid<1||pid===process.pid)throw Error('Некорректный PID редактора');const until=Date.now()+timeout;while(alive(pid)){if(Date.now()>until)throw Error('Закройте Mango IDE и повторите обновление');await new Promise(resolve=>setTimeout(resolve,500));}}
module.exports={prepare,apply,rollback,unpack,inventory,health,waitForExit,paths};

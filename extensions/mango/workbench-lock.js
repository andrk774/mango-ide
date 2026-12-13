'use strict';
const fs=require('node:fs/promises'),crypto=require('node:crypto');
function alive(pid){if(!Number.isSafeInteger(pid)||pid<1)return true;try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
const busy=file=>Error('Рабочий процесс занят другим окном или блокировка не подтверждена. Данные сохранены. Журнал блокировки: '+file);
async function owner(file){
 let record;try{record=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')throw e;throw busy(file);}
 if(record.version!==1||typeof record.nonce!=='string'||!record.nonce||!Number.isSafeInteger(record.pid)||record.pid<1)throw busy(file);
 return record;
}
async function create(file){
 const record={version:1,pid:process.pid,nonce:crypto.randomUUID()},handle=await fs.open(file,'wx',0o600);
 try{await handle.writeFile(JSON.stringify(record));await handle.sync();}finally{await handle.close();}
 return async()=>{const current=await owner(file);if(current.nonce!==record.nonce)throw busy(file);await fs.unlink(file);};
}
async function acquire(file){
 try{return await create(file);}catch(e){if(e.code!=='EEXIST')throw e;}
 let previous;try{previous=await owner(file);}catch(e){if(e.code==='ENOENT')return create(file);throw e;}
 if(alive(previous.pid))throw busy(file);
 // Serialize recovery and re-read ownership while holding the recovery guard.
 // Unknown/legacy locks are never removed, and active writers are never evicted.
 const guard=file+'.recover';let handle;
 try{handle=await fs.open(guard,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw busy(guard);throw e;}
 try{
  await handle.writeFile(JSON.stringify({version:1,pid:process.pid,nonce:crypto.randomUUID()}));await handle.sync();
  let current;try{current=await owner(file);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(current){if(current.nonce!==previous.nonce||alive(current.pid))throw busy(file);await fs.unlink(file);}
  return await create(file);
 }finally{await handle.close();await fs.unlink(guard);}
}
module.exports={acquire};

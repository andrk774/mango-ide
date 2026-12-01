'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
function alive(pid){if(!Number.isSafeInteger(pid)||pid<=0)return true;try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
async function atomic(file,value){const temp=file+'.tmp-'+crypto.randomUUID();const h=await fs.open(temp,'wx',0o600);try{await h.writeFile(JSON.stringify(value));await h.sync();}finally{await h.close();}await fs.rename(temp,file);}
class JobOwnership{
 constructor(directory,command){this.directory=directory?path.resolve(directory):null;this.command=command;this.owner=crypto.randomUUID();}
 async register(name){if(!this.directory)return null;await fs.mkdir(this.directory,{recursive:true,mode:0o700});const record={version:1,name,owner:this.owner,pid:process.pid,clientPid:null,createdAt:new Date().toISOString()};await atomic(path.join(this.directory,name+'.json'),record);return record;}
 async client(record,pid){if(!record)return;record.clientPid=pid;await atomic(path.join(this.directory,record.name+'.json'),record);}
 async forget(record){if(record)await fs.unlink(path.join(this.directory,record.name+'.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});}
 async recover(){if(!this.directory)return {removed:[],skipped:[],errors:[]};await fs.mkdir(this.directory,{recursive:true,mode:0o700});const result={removed:[],skipped:[],errors:[]};for(const file of await fs.readdir(this.directory)){
  if(!/^mango-ide-check-[a-f0-9-]{36}\.json$/.test(file))continue;
  const full=path.join(this.directory,file);
  try{const r=JSON.parse(await fs.readFile(full,'utf8'));if(r.version!==1||r.name+'.json'!==file||!/^[a-f0-9-]{36}$/.test(r.owner))throw Error('Invalid job ownership record');
   if(alive(r.pid)){result.skipped.push({file,reason:'owner_alive'});continue;}
   // The listing distinguishes absent containers from daemon failure. Never forget on inspect error.
   const ids=(await this.command(['ps','-aq','--no-trunc','--filter','name=^/'+r.name+'$'])).trim().split(/\s+/).filter(Boolean);
   if(!ids.length){if(r.clientPid&&alive(r.clientPid)){result.skipped.push({file,reason:'client_may_create_container'});continue;}await this.forget(r);continue;}
   if(ids.length!==1||!/^[a-f0-9]{64}$/.test(ids[0]))throw Error('Ambiguous container identity');
   const data=JSON.parse(await this.command(['inspect',ids[0],'--format','{{json .Config.Labels}}']));
   if(data['mango.ide.check']!=='true'||data['mango.ide.owner']!==r.owner)throw Error('Container ownership label mismatch');
   // Concurrent recovery is safe: immutable IDs cannot refer to a newly created container.
   try{await this.command(['rm','-f',ids[0]]);}catch(e){const remaining=(await this.command(['ps','-aq','--no-trunc','--filter','id='+ids[0]])).trim();if(remaining)throw e;}
   await this.forget(r);result.removed.push(r.name);
  }catch(e){if(e.code!=='ENOENT')result.errors.push({file,message:e.message});}
 }return result;}
}
module.exports={alive,atomic,JobOwnership};

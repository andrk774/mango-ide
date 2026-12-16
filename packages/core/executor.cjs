'use strict';
const {spawn}=require('node:child_process'),crypto=require('node:crypto');
const {Workspace,redact}=require('./workspace.cjs');
const {JobOwnership}=require('./ownership.cjs');
const PY="import json,sys,pathlib,subprocess,base64\nd=json.load(sys.stdin)\nfor p,v in d['files'].items():\n f=pathlib.Path('/work')/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(base64.b64decode(v))\nsys.exit(subprocess.run(d['command'],cwd='/work').returncode)";
const JS="let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const d=JSON.parse(s),fs=require('node:fs'),p=require('node:path');for(const [k,v] of Object.entries(d.files)){const f=p.join('/work',k);fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,Buffer.from(v,'base64'));}const c=require('node:child_process').spawn(d.command[0],d.command.slice(1),{cwd:'/work',stdio:['ignore','inherit','inherit']});c.on('error',()=>process.exit(127));c.on('exit',(code)=>process.exit(code===null?1:code));});";
class DockerExecutor{
 constructor({docker='docker',images={},timeoutMs=120000,stateDirectory}={}){this.ownership=new JobOwnership(stateDirectory,args=>this.command(args));this.docker=docker;this.images={...images};this.timeoutMs=Math.min(120000,timeoutMs);this.active=new Set();}
 async command(args){return new Promise((resolve,reject)=>{const child=spawn(this.docker,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';const timer=setTimeout(()=>{child.kill();reject(Error('Docker lifecycle timed out'));},10000);child.on('error',()=>{clearTimeout(timer);reject(Error('Docker is unavailable'));});for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output=(output+data.toString()).slice(-10000);});child.on('close',code=>{clearTimeout(timer);if(code!==0)reject(Error('Docker lifecycle failed'));else resolve(output);});});}
 async recoverOrphans(){return this.ownership.recover();}
 async available(){
  try{
   const report=await this.command(['info','--format','MANGO_INFO|{{.OSType}}|{{.Architecture}}|{{.OperatingSystem}}|{{.CgroupDriver}}|{{.PidsLimit}}|{{.MemoryLimit}}|{{.CPUCfsQuota}}|{{.SwapLimit}}']);
   const line=report.split(/\r?\n/).find(x=>x.startsWith('MANGO_INFO|'));
   const [,osType,architecture,os,driver,pids,memory,cpu,swap]=line.split('|');
   if(osType!=='linux')throw Error('Linux containers required');
   if(!driver||driver==='none'||[pids,memory,cpu,swap].some(value=>value!=='true')){
    return {available:false,reason:'Docker не поддерживает требуемые лимиты cgroups (процессы, память, CPU и swap). Автопроверка не запущена.'};
   }
   return {available:true,architecture,os};
  }catch{return {available:false,reason:'Docker with Linux containers is required. Host execution is disabled.'};}
 }
 async run({root,workspace=new Workspace(root,{maxBytes:100*1024*1024}),language,command,signal}){
  signal?.throwIfAborted();if(!['typescript','python'].includes(language))throw Error('Unsupported check language');const image=this.images[language];if(typeof image!=='string'||!/^[-\w./:]+@sha256:[a-f0-9]{64}$/.test(image))throw Error('Configure a platform-specific immutable Docker image');
  if(!Array.isArray(command)||!command.length||command.length>32||command.some(x=>typeof x!=='string'||x.length>4096||x.includes('\0')))throw Error('Invalid approved check command');
  const backend=await this.available();if(!backend.available)throw Error(backend.reason);
  const files={};let bytes=0;for(const p of await workspace.list()){signal?.throwIfAborted();const data=await workspace.read(p);bytes+=Buffer.byteLength(data.text);if(bytes>100*1024*1024)throw Error('Snapshot exceeds 100 MiB');files[p]=Buffer.from(data.text).toString('base64');}
  const snapshotSha256=crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex'),name='mango-ide-check-'+crypto.randomUUID();
  const args=['run','--pull','never','--name',name,'--label','mango.ide.check=true','--label','mango.ide.owner='+this.ownership.owner,'--rm','-i','--network','none','--read-only','--user','65534:65534','--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','128','--memory','2g','--memory-swap','2g','--cpus','2','--log-driver','none','--tmpfs','/work:rw,noexec,nosuid,nodev,size=1006632960,uid=65534,gid=65534,mode=0700','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=67108864,uid=65534,gid=65534,mode=0700','--workdir','/work','--env','PYTHONDONTWRITEBYTECODE=1',image,...(language==='python'?['python','-I','-c',PY]:['node','-e',JS])];
  signal?.throwIfAborted();const ownership=await this.ownership.register(name);if(signal?.aborted){await this.ownership.forget(ownership);signal.throwIfAborted();}const started=Date.now(),child=spawn(this.docker,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});this.active.add(name);let log=Buffer.alloc(0),truncated=false,stopReason=null,cleaning=null;
  const stop=reason=>{stopReason=reason;cleaning??=(async()=>{for(let attempt=0;attempt<10;attempt++){try{await this.command(['rm','-f',name]);return;}catch{await new Promise(r=>setTimeout(r,100));}}child.kill();throw Error('Container cleanup failed; recovery_required: inspect '+name);})();return cleaning;};
  const abort=()=>{void stop('cancelled').catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(()=>{void stop('timeout').catch(()=>{});},this.timeoutMs);
  const drain=data=>{const left=2*1024*1024-log.length;if(data.length>left)truncated=true;if(left>0)log=Buffer.concat([log,data.subarray(0,left)]);};child.stdout.on('data',drain);child.stderr.on('data',drain);child.stdin.on('error',()=>{});
  try{const completed=new Promise((resolve,reject)=>{child.once('error',()=>reject(Error('Docker process failed to start')));child.once('close',code=>resolve(code));});completed.catch(()=>{});await this.ownership.client(ownership,child.pid);child.stdin.end(JSON.stringify({files,command}));const exitCode=await completed;if(cleaning)await cleaning;return {passed:exitCode===0&&!stopReason,exitCode,reason:stopReason||'exit',log:redact(log.toString('utf8')),truncated,durationMs:Date.now()-started,snapshotSha256,image,command};}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);this.active.delete(name);if(child.exitCode===null)await stop('cleanup');try{const ids=(await this.command(['ps','-aq','--filter','name=^/'+name+'$'])).trim();if(!ids)await this.ownership.forget(ownership);}catch{/* Retain journal when daemon state is unknown. */}}
 }
}
module.exports={DockerExecutor};

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const tar=require('tar'),update=require('../portable-update');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-portable-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const app=path.join(root,'Mango IDE'),next=path.join(root,'new-package');
 for(const [folder,version] of [[app,'1.0.0'],[next,'1.1.0']]){await fs.mkdir(path.join(folder,'resources/app'),{recursive:true});await fs.mkdir(path.join(folder,'data'));await fs.writeFile(path.join(folder,'resources/app/product.json'),JSON.stringify({nameShort:'Mango IDE',applicationName:'mango-ide',mangoVersion:version}));await fs.writeFile(path.join(folder,'mango-ide'),'fixture '+version);}
 await fs.writeFile(path.join(app,'data/settings.json'),'private settings');const archive=path.join(root,'candidate.tar.gz');await tar.c({gzip:true,file:archive,cwd:next},['resources','data','mango-ide']);const sha256=crypto.createHash('sha256').update(await fs.readFile(archive)).digest('hex');return {app,root,archive,sha256};
}
const probe=async folder=>({version:JSON.parse(await fs.readFile(path.join(folder,'resources/app/product.json'),'utf8')).mangoVersion});
test('portable update verifies package, preserves profile, and explicit rollback preserves later settings',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f});const result=await update.apply(prepared.journal,{probe});assert.equal(result.state,'installed');assert.equal((await probe(f.app)).version,'1.1.0');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');
 await fs.writeFile(path.join(f.app,'data/settings.json'),'later settings');await update.rollback(prepared.journal,{probe});assert.equal((await probe(f.app)).version,'1.0.0');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'later settings');
});
test('failed startup rolls back application and original profile without deleting failed candidate',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f});await assert.rejects(update.apply(prepared.journal,{probe:async()=>{throw Error('fixture startup failed');}}),/восстановлена/);assert.equal((await probe(f.app)).version,'1.0.0');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');const p=await update.paths(prepared.journal);assert.equal(p.record.state,'rolled_back');assert.equal((await probe(p.rejected)).version,'1.1.0');
});
test('interruption after profile move restores a usable previous layout',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f});await assert.rejects(update.apply(prepared.journal,{probe,afterPhase:async phase=>{if(phase==='profile_moved')throw Error('interrupted');}}),/восстановлена/);assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');
});
test('changes after preparation block replacement and checksum mismatch never reaches installation',async t=>{
 const f=await fixture(t);await assert.rejects(update.prepare({installation:f.app,...f,sha256:'0'.repeat(64)}),/SHA256/);const prepared=await update.prepare({installation:f.app,...f});await fs.writeFile(path.join(f.app,'mango-ide'),'user changed file');await assert.rejects(update.apply(prepared.journal,{probe}),/изменились/);assert.equal(await fs.readFile(path.join(f.app,'mango-ide'),'utf8'),'user changed file');
});
test('recovery from a dead updater journal restores the original profile and releases its lock',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f}),p=await update.paths(prepared.journal);
 const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','process.exit(0)']);await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
 await fs.rename(p.installation,p.previous);await fs.rmdir(path.join(p.candidate,'data'));await fs.rename(path.join(p.previous,'data'),path.join(p.candidate,'data'));
 await fs.writeFile(p.journal,JSON.stringify({...p.record,state:'profile_moved'}));await fs.writeFile(p.lock,JSON.stringify({id:p.record.id,pid:child.pid}));
 assert.equal((await update.rollback(p.journal,{recover:true,probe})).state,'rolled_back');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');await assert.rejects(fs.access(p.lock));
});
test('recovery before the first rename aborts the prepared transaction without replacing the application',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f});const result=await update.rollback(prepared.journal,{recover:true,probe});assert.equal(result.state,'aborted');assert.equal((await probe(f.app)).version,'1.0.0');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');
});
test('UI updater starts outside the installation and does not inherit editor entrypoints',async t=>{
 const f=await fixture(t),prepared=await update.prepare({installation:f.app,...f}),previous={pid:process.env.VSCODE_PID,entry:process.env.VSCODE_ESM_ENTRYPOINT};
 t.after(()=>{for(const [name,value] of [['VSCODE_PID',previous.pid],['VSCODE_ESM_ENTRYPOINT',previous.entry]])if(value===undefined)delete process.env[name];else process.env[name]=value;});
 process.env.VSCODE_PID=String(process.pid);process.env.VSCODE_ESM_ENTRYPOINT='fixture-editor-entrypoint';let options,args,quit;
 const v={env:{appRoot:path.join(f.app,'resources/app')},workspace:{getConfiguration:()=>({get:()=>process.execPath})},window:{showWarningMessage:async()=> 'Закрыть и продолжить'},commands:{executeCommand:async command=>{quit=command;}}};
 await require('../portable-update-ui').launch(v,{},prepared.journal,'apply',{spawnChild:(_binary,argv,opts)=>{args=argv;options=opts;const child=new(require('node:events').EventEmitter)();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;}});
 assert.equal(options.cwd,path.join(path.dirname(prepared.journal),'runner'));assert.equal(options.env.VSCODE_ESM_ENTRYPOINT,undefined);assert.deepEqual(args.slice(-2),['--wait-pid',String(process.pid)]);assert.equal(quit,'workbench.action.quit');
});
function storedWindowsZip(entries){
 const {crc32}=require('node:zlib'),parts=[],directory=[];let offset=0;
 for(const [name,text] of entries){const file=Buffer.from(name),data=Buffer.from(text),local=Buffer.alloc(30),central=Buffer.alloc(46),crc=crc32(data);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(file.length,26);
  central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(file.length,28);central.writeUInt32LE(name.endsWith('\\')?0x10:0,38);central.writeUInt32LE(offset,42);
  parts.push(local,file,data);directory.push(central,file);offset+=local.length+file.length+data.length;
 }
 const central=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...parts,central,end]);
}
test('Windows .NET ZIP separators are normalized before portable package extraction',async t=>{
 const f=await fixture(t),archive=path.join(f.root,'windows.zip');const bytes=storedWindowsZip([['data\\',''],['resources\\app\\product.json',JSON.stringify({nameShort:'Mango IDE',applicationName:'mango-ide',mangoVersion:'1.1.0'})],['mango-ide','fixture executable']]);await fs.writeFile(archive,bytes);
 const prepared=await update.prepare({installation:f.app,archive,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});await update.apply(prepared.journal,{probe});assert.equal((await probe(f.app)).version,'1.1.0');assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'private settings');await update.rollback(prepared.journal,{probe});assert.equal((await probe(f.app)).version,'1.0.0');
});

test('rollback tolerates a transient Windows rename lock after CLI startup', async t => {
 const f=await fixture(t), prepared=await update.prepare({installation:f.app,...f});
 await update.apply(prepared.journal,{probe});
 const p=await update.paths(prepared.journal);
 await fs.writeFile(path.join(f.app,'data/settings.json'),'latest profile');
 const rename=fs.rename;
 let attempts=0;
 t.mock.method(fs,'rename',async (from,to)=>{
  if(from===f.app && to===p.rejected && ++attempts<=2){
   throw Object.assign(Error('temporary lock'),{code:attempts===1?'EPERM':'EBUSY'});
  }
  return rename(from,to);
 });
 const result=await update.rollback(prepared.journal,{probe});
 assert.equal(result.state,'rolled_back');
 assert.equal(attempts,3);
 assert.equal(await fs.readFile(path.join(f.app,'data/settings.json'),'utf8'),'latest profile');
 assert.equal((await probe(f.app)).version,'1.0.0');
 await assert.rejects(fs.stat(p.lock),{code:'ENOENT'});
});

test('rollback refuses a directory created during a retry and closes its recovery lock', async t => {
 const f=await fixture(t), prepared=await update.prepare({installation:f.app,...f});
 await update.apply(prepared.journal,{probe});
 const p=await update.paths(prepared.journal), rename=fs.rename, open=fs.open;
 let attempts=0,handle;
 t.mock.method(fs,'open',async (...args)=>{
  const h=await open(...args);
  if(args[0]===p.lock)handle=h;
  return h;
 });
 t.mock.method(fs,'rename',async (from,to)=>{
  if(from===f.app && to===p.rejected && ++attempts===1){
   await fs.mkdir(to);
   await fs.writeFile(path.join(to,'keep'),'my file');
   throw Object.assign(Error('temporary lock'),{code:'EACCES'});
  }
  return rename(from,to);
 });
 await assert.rejects(update.rollback(prepared.journal,{probe}),{code:'EEXIST'});
 assert.equal(attempts,1);
 assert.equal(handle.fd,-1);
 assert.equal((await fs.stat(p.lock)).isFile(),true);
 assert.equal(await fs.readFile(path.join(p.rejected,'keep'),'utf8'),'my file');
 assert.equal((await probe(f.app)).version,'1.1.0');
 assert.equal((await probe(p.previous)).version,'1.0.0');
});

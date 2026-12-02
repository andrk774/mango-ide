'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
exports.activate=async context=>{
 const vscode=require('vscode'),out=process.env.MANGO_LINUX_REPORT,phase=process.env.MANGO_LINUX_PHASE;
 const report={status:'RUNNING',phase,platform:process.platform,startedAt:new Date().toISOString(),apiRequests:0,checks:[]};
 const watchdog=setTimeout(()=>{report.status='FAIL';report.error='Native storage test deadline exceeded';finish();},45000);
 function finish(){clearTimeout(watchdog);fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');setTimeout(()=>vscode.commands.executeCommand('workbench.action.quit'),200);}
 try{
  assert.equal(process.platform,'linux');
  const extension=vscode.extensions.getExtension('mango.mango-assistant');assert(extension);await extension.activate();
  const {SecretStore}=require(path.join(extension.extensionPath,'secret-store.js'));
  const attest=()=>vscode.commands.executeCommand('_mango.secretStorageStatus');
  const store=new SecretStore(context.secrets,'linux',attest),marker='MANGO_SYNTHETIC_LINUX_STORAGE_'+process.env.MANGO_LINUX_MARKER;
  report.appRoot=vscode.env.appRoot;report.backend=await attest();report.markerSha256=crypto.createHash('sha256').update(marker).digest('hex');
  if(phase==='store'){
   assert.equal(report.backend.provider,'gnome_libsecret');assert.equal(report.backend.storageType,'persisted');
   await store.save(marker);assert.equal(await store.load(),marker);report.checks.push('protected-write-readback');
  }else if(phase==='read'){
   assert.equal(await store.load(),marker);report.checks.push('secret-survives-full-app-restart');
  }else if(phase==='delete'){
   await store.clear();assert.equal(await store.load(),null);report.checks.push('delete-confirmed');
  }else if(phase==='basic'){
   assert.equal(report.backend.provider,'basic_text');await assert.rejects(store.save(marker));await assert.rejects(store.load());report.checks.push('basic-text-save-and-load-denied');
  }else throw Error('Unknown test phase');
  await vscode.commands.executeCommand('mango.open');report.status='PASS';
 }catch(error){report.status='FAIL';report.error=String(error.stack).replace(/MANGO_SYNTHETIC_LINUX_STORAGE_[a-zA-Z0-9-]+/g,'[synthetic marker]');}
 report.completedAt=new Date().toISOString();finish();
};

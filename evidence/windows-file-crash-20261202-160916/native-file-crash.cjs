'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
exports.run=async function(context,vscode){
 const root=vscode.workspace.workspaceFolders[0].uri.fsPath,phase=process.env.MANGO_FILE_CRASH_PHASE,reportFile=process.env.MANGO_FILE_CRASH_REPORT,marker=process.env.MANGO_FILE_CRASH_MARKER;
 const report={startedAt:new Date().toISOString(),phase,executable:process.execPath,appRoot:vscode.env.appRoot,harnessSha256:sha(await fs.readFile(__filename)),results:[],status:'RUNNING',apiRequests:0,scope:'Actual normal packaged editor force-killed after real partial file batch and durable operation journal; explicit automated recovery confirmation after restart. Synthetic settled budget, no model requests.'};
 const save=()=>fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
 let controller;
 try{
  const ext=vscode.extensions.getExtension('mango.mango-assistant'),{Assistant}=require(path.join(ext.extensionPath,'extension.js')),mangoApi=require('node:module').createRequire(path.join(ext.extensionPath,'extension.js'))('vscode');report.mangoVersion=JSON.parse(await fs.readFile(path.join(vscode.env.appRoot,'product.json'),'utf8')).mangoVersion;report.extensionSha256=sha(await fs.readFile(path.join(ext.extensionPath,'extension.js')));
  const originalResolve=Assistant.prototype.resolveWebviewView;Assistant.prototype.resolveWebviewView=function(view){controller=this;return originalResolve.call(this,view);};await ext.activate();await vscode.commands.executeCommand('mango.open');for(let n=0;n<100&&!controller;n++)await wait(50);Assistant.prototype.resolveWebviewView=originalResolve;assert(controller);await controller.restorePromise;controller.mode='auto';
  const storage=controller.context.globalStorageUri.fsPath,ledger=new(controller.core().Ledger)(1,{directory:path.join(storage,'sessions'),sessionId:'partial-crash-'+marker});
  const locked=path.join(root,'locked.txt'),first=path.join(root,'first.txt'),third=path.join(root,'third.txt'),stateFile=path.join(root,'crash-state.json');
  const contents=async()=>{const names=await fs.readdir(root);return {first:names.includes('first.txt'),locked:names.includes('locked.txt'),third:names.includes('third.txt'),lockedSha256:sha(await fs.readFile(locked))};};
  if(phase==='seed'){
   await fs.writeFile(locked,'locked original\r\n');await fs.writeFile(path.join(root,'unrelated.txt'),'independent user data\n');
   cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});cp.execFileSync('git',['add','locked.txt'],{cwd:root,windowsHide:true});const indexHash=sha(await fs.readFile(path.join(root,'.git/index')));
   controller.messages=[{role:'user',text:'Partial batch crash '+marker}];controller.running=true;await controller.save();controller.running=false;
   await ledger.reserve(.125,'settled-before-apply');await ledger.settle(.125,'settled-before-apply');
   const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(locked));controller.requestBuffers={'locked.txt':{text:doc.getText(),version:doc.version}};
   const proposal=await controller.prepare({changes:[{path:'first.txt',operation:'create',content:'first\n'},{path:'locked.txt',operation:'delete'},{path:'third.txt',operation:'create',content:'third\n'}]});
   const ready=path.join(root,'lock.ready'),release=path.join(root,'lock.release'),lockScript=path.join(root,'hold.ps1');await fs.writeFile(lockScript,"param([string]$Target,[string]$Ready,[string]$Release)\n$h=[IO.File]::Open($Target,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)\ntry{[IO.File]::WriteAllText($Ready,'ready');while(-not(Test-Path -LiteralPath $Release)){Start-Sleep -Milliseconds 50}}finally{$h.Dispose()}\n");
   cp.spawn('powershell.exe',['-NoProfile','-File',lockScript,'-Target',locked,'-Ready',ready,'-Release',release],{windowsHide:true,stdio:'ignore'});
   for(let n=0;n<100;n++){try{await fs.access(ready);break;}catch{await wait(50);}}await fs.access(ready);
   const write=controller.writeJournal.bind(controller);controller.writeJournal=async(id,p,state)=>{await write(id,p,state);if(state==='recovery_required'){
    const files=await contents();assert(files.first&&files.locked&&!files.third);const record={proposalId:proposal.proposalId,indexHash,files,history:controller.messages,budget:ledger.snapshot()};await fs.writeFile(stateFile,JSON.stringify(record));await fs.writeFile(release,'release');
    report.status='READY_FOR_KILL';report.checkpoint=record;report.results.push({name:'partial_batch_and_recovery_journal_durable',status:'PASS'});await save();await fs.writeFile(process.env.MANGO_FILE_CRASH_SIGNAL,'ready');await new Promise(()=>{});
   }};
   await controller.apply(proposal.proposalId,false);throw Error('Partial write crash checkpoint was not reached');
  }else if(phase==='recover'){
   const seed=JSON.parse(await fs.readFile(stateFile,'utf8'));assert.match(controller.state,/прервана/);assert.deepEqual(controller.messages,seed.history);await ledger.initialize();assert.deepEqual(ledger.snapshot(),seed.budget);
   assert.deepEqual(await contents(),seed.files);await wait(700);assert.deepEqual(await contents(),seed.files);assert.equal(controller.running,false);assert.equal(controller.session,null);report.results.push({name:'restart_preserves_partial_files_history_budget_without_auto_retry',status:'PASS'});
   const quick=mangoApi.window.showQuickPick,warn=mangoApi.window.showWarningMessage;let selected=false,confirmed=false;
   try{mangoApi.window.showQuickPick=async choices=>{selected=true;return choices.find(x=>x.label===seed.proposalId);};mangoApi.window.showWarningMessage=async()=>{confirmed=true;return 'Восстановить';};await controller.recover();}finally{mangoApi.window.showQuickPick=quick;mangoApi.window.showWarningMessage=warn;}
   assert(selected&&confirmed);const files=await contents();assert(!files.first&&files.locked&&!files.third);assert.equal(files.lockedSha256,seed.files.lockedSha256);assert.equal((await fs.readFile(path.join(root,'unrelated.txt'),'utf8')),'independent user data\n');assert.equal(sha(await fs.readFile(path.join(root,'.git/index'))),seed.indexHash);
   const journal=JSON.parse(await fs.readFile(path.join(storage,'operations',seed.proposalId+'.json'),'utf8'));assert.equal(journal.state,'recovered');report.results.push({name:'explicit_recovery_restores_exact_files_and_preserves_index',status:'PASS'});report.status='PASS';report.files=files;report.budget=ledger.snapshot();report.journalState=journal.state;
  }else throw Error('Unknown crash phase');
 }catch(e){report.status='FAIL';report.error=String(e.stack);throw e;}
 finally{report.completedAt=new Date().toISOString();await save();}
};

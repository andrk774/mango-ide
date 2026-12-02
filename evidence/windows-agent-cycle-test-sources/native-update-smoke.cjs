'use strict';
// Invoked by a normal development-probe activation, not extensionTestsPath:
// normal window quit exercises editor hot-exit/backup behavior across updates.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.run=async function(context,vscode){
 assert(vscode?.workspace,'Use the installed probe extension API');
 const phase=process.env.MANGO_UPDATE_PHASE,marker=process.env.MANGO_UPDATE_MARKER,reportFile=process.env.MANGO_UPDATE_REPORT,expected=process.env.MANGO_UPDATE_VERSION;
 assert(['seed','verify'].includes(phase)&&marker&&reportFile&&expected,'Update probe environment required');
 const project=vscode.workspace.workspaceFolders[0].uri.fsPath;
 const report={startedAt:new Date().toISOString(),phase,expectedMangoVersion:expected,appName:vscode.env.appName,appRoot:vscode.env.appRoot,executable:process.execPath,profileStorage:context.globalStorageUri.fsPath,scope:'Native manual package update with synthetic key and budget in dedicated probe namespace; no provider calls or user-profile access',results:[],status:'FAIL'};
 const check=async(name,fn)=>{await fn();report.results.push({name,status:'PASS'});};
 try{
  const product=JSON.parse(await fs.readFile(path.join(vscode.env.appRoot,'product.json'),'utf8'));
  await check('expected_mango_package_version',async()=>{assert.equal(product.mangoVersion,expected);report.mangoVersion=product.mangoVersion;});
  const extension=vscode.extensions.getExtension('mango.mango-assistant');assert(extension);assert(!path.relative(path.join(vscode.env.appRoot,'extensions'),extension.extensionPath).startsWith('..'));
  const {Assistant}=require(path.join(extension.extensionPath,'extension.js'));
  const {SecretStore}=require(path.join(extension.extensionPath,'secret-store.js'));
  const {Ledger}=require(path.join(extension.extensionPath,'core/index.cjs'));
  const storage=context.globalStorageUri.fsPath,userDirectory=path.dirname(path.dirname(storage)),keybindings=path.join(userDirectory,'keybindings.json');
  report.userDirectory=userDirectory;
  const secret=new SecretStore(context.secrets),syntheticKey='MANGO_UPDATE_SECRET_'+marker;
  const controllerContext={globalStorageUri:context.globalStorageUri};
  const controller=new Assistant(controllerContext);if(controller.restorePromise)await controller.restorePromise;else await controller.restore();
  const ledgerDirectory=path.join(storage,'sessions'),ledgerFile=path.join(ledgerDirectory,'update-synthetic.json');
  const historyFile=path.join(storage,'history.json');
  const binding=[{key:'ctrl+alt+9',command:'mango.open'}],original='value = 1\n',dirty='# UNSAVED_UPDATE_'+marker+'\n'+original;
  const sample=vscode.Uri.file(path.join(project,'sample.py'));
  if(phase==='seed'){
   await vscode.workspace.getConfiguration('editor').update('fontSize',17,vscode.ConfigurationTarget.Global);
   await vscode.workspace.getConfiguration('files').update('autoSave','off',vscode.ConfigurationTarget.Global);
   await vscode.workspace.getConfiguration('files').update('hotExit','onExitAndWindowClose',vscode.ConfigurationTarget.Global);
   await vscode.workspace.getConfiguration('window').update('restoreWindows','all',vscode.ConfigurationTarget.Global);
   await fs.mkdir(userDirectory,{recursive:true});await fs.writeFile(keybindings,JSON.stringify(binding,null,2)+'\n');
   await check('synthetic_key_stored_with_packaged_adapter',async()=>{assert(secret.supported);await secret.save(syntheticKey);assert.equal(await secret.load(),syntheticKey);report.syntheticKeySha256=digest(syntheticKey);});
   controller.messages=[{role:'user',text:'UPDATE_HISTORY_'+marker},{role:'assistant',text:'Synthetic update checkpoint; no API request'}];controller.running=true;await controller.save();controller.running=false;
   const ledger=new Ledger(1,{directory:ledgerDirectory,sessionId:'update-synthetic'});await ledger.reserve(.25,'synthetic-update-charge');await ledger.settle(.125,'synthetic-update-charge');
   await check('history_budget_and_settings_seeded',async()=>{assert.equal(ledger.snapshot().spent,.125);assert.equal(vscode.workspace.getConfiguration('editor').get('fontSize'),17);report.historySha256=digest(await fs.readFile(historyFile));report.ledgerSha256=digest(await fs.readFile(ledgerFile));report.keybindingsSha256=digest(await fs.readFile(keybindings));});
   await fs.writeFile(sample.fsPath,original);const document=await vscode.workspace.openTextDocument(sample);await vscode.window.showTextDocument(document);const edit=new vscode.WorkspaceEdit();edit.replace(sample,new vscode.Range(document.positionAt(0),document.positionAt(document.getText().length)),dirty);assert(await vscode.workspace.applyEdit(edit));
   await check('unsaved_editor_buffer_seeded_for_hot_exit',async()=>{assert(document.isDirty);assert.equal(document.getText(),dirty);assert.equal(await fs.readFile(sample.fsPath,'utf8'),original);report.dirtyBufferSha256=digest(dirty);report.diskSha256=digest(original);});
  }else{
   const seed=JSON.parse(await fs.readFile(process.env.MANGO_UPDATE_SEED_REPORT,'utf8'));
   await check('settings_and_keybindings_survive_update',async()=>{assert.equal(vscode.workspace.getConfiguration('editor').get('fontSize'),17);assert.equal(vscode.workspace.getConfiguration('files').get('autoSave'),'off');assert.equal(digest(await fs.readFile(keybindings)),seed.keybindingsSha256);});
   await check('synthetic_protected_key_survives_update',async()=>{assert.equal(await secret.load(),syntheticKey);report.syntheticKeySha256=digest(syntheticKey);});
   await check('history_and_budget_survive_without_auto_resume',async()=>{
    assert.equal(digest(await fs.readFile(historyFile)),seed.historySha256);assert.equal(digest(await fs.readFile(ledgerFile)),seed.ledgerSha256);
    assert(controller.messages.some(m=>m.text==='UPDATE_HISTORY_'+marker));assert.equal(controller.running,false);assert.equal(controller.session,null);assert.match(controller.state,/прервана/);
    const ledger=new Ledger(1,{directory:ledgerDirectory,sessionId:'update-synthetic'});await ledger.initialize();assert.equal(ledger.snapshot().spent,.125);assert.equal(ledger.snapshot().pending,null);assert.equal(ledger.snapshot().unknown,false);
   });
   const document=await vscode.workspace.openTextDocument(sample);await vscode.window.showTextDocument(document);
   for(let i=0;i<50&&document.getText()!==dirty;i++)await wait(100);
   await check('unsaved_buffer_restored_after_package_update',async()=>{assert.equal(document.getText(),dirty);assert.equal(document.isDirty,true);assert.equal(await fs.readFile(sample.fsPath,'utf8'),original);report.dirtyBufferSha256=digest(document.getText());report.diskSha256=digest(await fs.readFile(sample.fsPath));});
   report.preservedPaths={history:historyFile,ledger:ledgerFile,keybindings,settings:path.join(userDirectory,'settings.json'),project:sample.fsPath};
  }
  report.status='PASS';
 }catch(error){report.error=String(error.stack);}
 finally{report.completedAt=new Date().toISOString();await fs.mkdir(path.dirname(reportFile),{recursive:true});await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');}
};

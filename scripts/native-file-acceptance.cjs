'use strict';
// Runs only inside a final packaged editor. No model requests are made.
const vscode=require('vscode'),fs=require('node:fs/promises'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),wait=ms=>new Promise(r=>setTimeout(r,ms));
exports.run=async()=>{
 const root=vscode.workspace.workspaceFolders[0].uri.fsPath,reportFile=process.env.MANGO_FILE_REPORT;
 const report={startedAt:new Date().toISOString(),platform:process.platform,arch:process.arch,appRoot:vscode.env.appRoot,executable:process.execPath,harnessSha256:sha(await fs.readFile(__filename)),scope:'Packaged editor and actual Mango controller; no provider calls. Dialog answers are explicitly automated for confirmation/recovery; hardware keyboard input is not claimed.',results:[]};
 const save=()=>fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
 const check=async(id,name,fn)=>{const start=Date.now();try{const evidence=await fn();report.results.push({id,name,status:'PASS',durationMs:Date.now()-start,evidence});}catch(e){report.results.push({id,name,status:'FAIL',durationMs:Date.now()-start,error:String(e.stack)});}await save();};
 const uri=n=>vscode.Uri.file(path.join(root,n));
 const disk=n=>fs.readFile(path.join(root,n));
 const put=async(n,bytes)=>{await fs.mkdir(path.dirname(path.join(root,n)),{recursive:true});await fs.writeFile(path.join(root,n),bytes);return vscode.workspace.openTextDocument(uri(n));};
 const replace=async(doc,text)=>{const e=new vscode.WorkspaceEdit();e.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),text);assert(await vscode.workspace.applyEdit(e));};
 let controller;
 try{
  const ext=vscode.extensions.getExtension('mango.mango-assistant');assert(ext);const mod=require(path.join(ext.extensionPath,'extension.js'));const mangoApi=require('node:module').createRequire(path.join(ext.extensionPath,'extension.js'))('vscode');
  report.mangoVersion=JSON.parse(await fs.readFile(path.join(vscode.env.appRoot,'product.json'),'utf8')).mangoVersion;report.extensionSha256=sha(await fs.readFile(path.join(ext.extensionPath,'extension.js')));
  const resolve=mod.Assistant.prototype.resolveWebviewView;
  mod.Assistant.prototype.resolveWebviewView=function(view){controller=this;return resolve.call(this,view);};
  await ext.activate();await vscode.commands.executeCommand('mango.open');
  for(let n=0;n<100&&!controller;n++)await wait(50);
  mod.Assistant.prototype.resolveWebviewView=resolve;assert(controller,'Actual packaged controller was not captured');await controller.restorePromise;
  assert.equal(path.relative(path.join(vscode.env.appRoot,'extensions'),ext.extensionPath),'mango');
  controller.mode='auto';controller.key='';
  const prepare=async changes=>{controller.requestBuffers={};for(const change of changes)if(change.operation!=='create'){const doc=await vscode.workspace.openTextDocument(uri(change.path));controller.requestBuffers[change.path]={text:doc.getText(),version:doc.version};}return controller.prepare({changes});};
  const git=args=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true});
  const dirtyFixture=JSON.parse(await fs.readFile(path.join(process.env.MANGO_FILE_FIXTURES,'fixture-dirty/scenario.json'),'utf8'));
  git(['init','--quiet']);git(['config','core.autocrlf','false']);await put('index.txt','index original\n');await put('dirty-fixture/tracked.txt',dirtyFixture.tracked);git(['add','index.txt','dirty-fixture/tracked.txt']);git(['-c','user.name=Mango Test','-c','user.email=mango-test@localhost','commit','--quiet','-m','Isolated acceptance baseline']);await fs.writeFile(path.join(root,'dirty-fixture/tracked.txt'),dirtyFixture.index);git(['add','dirty-fixture/tracked.txt']);const indexBefore=sha(await disk('.git/index'));
  const readAclScript=path.join(root,'read-acl.ps1');await fs.writeFile(readAclScript,'param([string]$Target)\n(Get-Acl -LiteralPath $Target).Sddl\n');const readAcl=name=>process.platform!=='win32'?require('node:fs').statSync(path.join(root,name)).mode:cp.execFileSync('powershell.exe',['-NoProfile','-File',readAclScript,'-Target',path.join(root,name)],{windowsHide:true,encoding:'utf8'}).trim();
  await check('D05','twenty_save_reopen_cycles_exact_encodings',async()=>{
   const entries=[['Мango Проект/日本語 café/utf8-lf.txt',Buffer.from('Русский café 日本語\nsecond line\n')],['Мango Проект/日本語 café/utf8-bom-crlf.txt',Buffer.concat([Buffer.from([239,187,191]),Buffer.from('Русский café 日本語\r\nsecond line\r\n')])],['Мango Проект/日本語 café/utf16le-bom.txt',Buffer.concat([Buffer.from([255,254]),Buffer.from('Русский café 日本語\r\nsecond line\r\n','utf16le')])]];
   const control=await fs.readFile(path.join(process.env.MANGO_FILE_FIXTURES,'fixture-patches/Mango Проект/日本語 café/bom.txt'));assert.equal(sha(control),'7d00111004b3faa8a6cb23f25bf6fecddb5e885636e3c3b6c8ba8a4d8c21bcf1');entries.push(['Mango Проект/日本語 café/bom.txt',control]);
   const out=[];for(const [name,bytes]of entries){await put(name,bytes);const aclBefore=readAcl(name);for(let i=0;i<20;i++){let doc=await vscode.workspace.openTextDocument(uri(name));await vscode.window.showTextDocument(doc);const original=doc.getText();await replace(doc,original+'temporary');assert(await doc.save());await replace(doc,original);assert(await doc.save());await vscode.commands.executeCommand('workbench.action.closeActiveEditor');assert.deepEqual(await disk(name),bytes,'Byte drift cycle '+i+' '+name);doc=await vscode.workspace.openTextDocument(uri(name));assert.equal(doc.getText(),original);}const aclAfter=readAcl(name);assert.equal(aclAfter,aclBefore,'File permissions drift in save cycles');out.push({path:name,cycles:20,bytes:bytes.length,sha256:sha(bytes),aclBefore,aclAfter});}return out;
  });
  await check('D05','case_and_destination_collisions_preserve_files',async()=>{
   const a=await put('collision/source.txt','source\n');await put('collision/target.txt','target\n');const before=sha(await disk('collision/source.txt'))+sha(await disk('collision/target.txt'));
   await assert.rejects(prepare([{path:'collision/source.txt',operation:'rename',to:'collision/target.txt'}]));
   await assert.rejects(prepare([{path:'collision/source.txt',operation:'create',content:'overwrite'}]));
   await assert.rejects(prepare([{path:'collision/source.txt',operation:'edit',content:'one'},{path:'collision/SOURCE.txt',operation:'edit',content:'two'}]));
   assert.equal(sha(await disk('collision/source.txt'))+sha(await disk('collision/target.txt')),before);return {collisions:3,original:a.getText(),unchanged:true};
  });
  await check('D07','review_diff_two_edits_create_auto_apply_undo',async()=>{
   const a=await put('set-one/a.ts','export const a = 1;\n'),b=await put('set-one/b.ts','export const b = 2;\n');
   const p=await prepare([{path:'set-one/a.ts',operation:'edit',content:'export const a = 10;\n'},{path:'set-one/b.ts',operation:'edit',content:'export const b = 20;\n'},{path:'set-one/new.ts',operation:'create',content:'export const c = 30;\n'}]);
   controller.mode='review';await controller.diff(p.proposalId);await assert.rejects(controller.apply(p.proposalId,false),/подтверждение/);assert.equal(a.getText(),'export const a = 1;\n');assert.equal(b.getText(),'export const b = 2;\n');assert(!(await fs.readdir(path.join(root,'set-one'))).includes('new.ts'));
   const diffs=[];for(let i=0;i<3;i++){const left=await vscode.workspace.openTextDocument(vscode.Uri.parse(`mango-preview:/${p.proposalId}/${i}/before`));const right=await vscode.workspace.openTextDocument(vscode.Uri.parse(`mango-preview:/${p.proposalId}/${i}/after`));assert.equal(left.getText(),i===0?'export const a = 1;\n':i===1?'export const b = 2;\n':'');assert.equal(right.getText(),['export const a = 10;\n','export const b = 20;\n','export const c = 30;\n'][i]);diffs.push({before:left.getText(),after:right.getText()});}
   controller.mode='auto';assert((await controller.apply(p.proposalId,false)).applied);assert.equal(a.getText(),'export const a = 10;\n');await controller.undo();assert.equal(a.getText(),'export const a = 1;\n');assert.equal(b.getText(),'export const b = 2;\n');assert(!(await fs.readdir(path.join(root,'set-one'))).includes('new.ts'));assert.equal(sha(await disk('.git/index')),indexBefore);return {diffs,reviewDenied:true,autoApplied:true,indexUnchanged:true};
  });
  await check('D07','delete_rename_case_rename_diff_and_exact_undo',async()=>{
   const original=Buffer.concat([Buffer.from([239,187,191]),Buffer.from('delete me\r\n')]);await put('set-two/delete.txt',original);await put('set-two/rename.txt','rename\n');await put('set-two/case.txt','case\r\n');
   const p=await prepare([{path:'set-two/delete.txt',operation:'delete'},{path:'set-two/rename.txt',operation:'rename',to:'set-two/renamed.txt'},{path:'set-two/case.txt',operation:'rename',to:'set-two/Case.txt'}]);await controller.diff(p.proposalId);
   for(let i=0;i<3;i++){const doc=await vscode.workspace.openTextDocument(vscode.Uri.parse(`mango-preview:/${p.proposalId}/${i}/after`));assert.equal(doc.getText(),i===0?'':i===1?'rename\n':'case\r\n');}
   await controller.apply(p.proposalId,false);let names=await fs.readdir(path.join(root,'set-two'));assert(!names.includes('delete.txt'));assert(names.includes('renamed.txt')&&names.includes('Case.txt'));await controller.undo();names=await fs.readdir(path.join(root,'set-two'));assert(names.includes('delete.txt')&&names.includes('rename.txt')&&names.includes('case.txt'));assert.deepEqual(await disk('set-two/delete.txt'),original);assert.equal(sha(await disk('.git/index')),indexBefore);return {operations:3,exactNamesAndBytesRestored:true,indexUnchanged:true};
  });
  await check('D07','review_explicit_confirmation_applies_only_selected_proposal',async()=>{
   const doc=await put('review/confirm.py','answer = 1\n');const p=await prepare([{path:'review/confirm.py',operation:'edit',content:'answer = 2\n'}]);controller.mode='review';
   const warn=mangoApi.window.showWarningMessage;let prompt;try{mangoApi.window.showWarningMessage=async(message,options,...items)=>{prompt={message,modal:options.modal,items};return 'Применить';};assert((await controller.apply(p.proposalId,true)).applied);}finally{mangoApi.window.showWarningMessage=warn;controller.mode='auto';}
   assert(prompt?.modal&&prompt.items.includes('Применить'));assert.equal(doc.getText(),'answer = 2\n');assert.equal((await disk('review/confirm.py')).toString(),'answer = 1\n');await controller.undo();assert.equal(doc.getText(),'answer = 1\n');return {prompt,confirmation:'Exact user-confirmation response supplied by native automation proxy',diskUnchanged:true};
  });
  await check('D08','concurrent_edit_dirty_buffer_untracked_and_undo_conflict',async()=>{
   const doc=await put('conflict/a.py','value = 1\n');await put('unrelated-untracked.txt','user independent\n');const sideHash=sha(await disk('unrelated-untracked.txt'));
   let p=await prepare([{path:'conflict/a.py',operation:'edit',content:'value = 2\n'}]);await replace(doc,'# USER DIRTY\nvalue = 1\n');await assert.rejects(controller.apply(p.proposalId,false),/Конфликт/);assert.equal(doc.getText(),'# USER DIRTY\nvalue = 1\n');
   p=await prepare([{path:'conflict/a.py',operation:'edit',content:'# USER DIRTY\nvalue = 2\n'}]);await controller.apply(p.proposalId,false);assert.equal((await disk('conflict/a.py')).toString(),'value = 1\n');await controller.undo();assert.equal(doc.getText(),'# USER DIRTY\nvalue = 1\n');assert(doc.isDirty);
   p=await prepare([{path:'conflict/a.py',operation:'edit',content:'# USER DIRTY\nvalue = 2\n'}]);await controller.apply(p.proposalId,false);await replace(doc,'# USER LATER\nvalue = 2\n');await assert.rejects(controller.undo(),/Конфликт Undo/);assert.equal(doc.getText(),'# USER LATER\nvalue = 2\n');assert.equal(sha(await disk('unrelated-untracked.txt')),sideHash);assert.equal(sha(await disk('.git/index')),indexBefore);return {concurrentApplyRejected:true,dirtyPreserved:true,undoConflictRejected:true,untrackedAndIndexUnchanged:true};
  });
  await check('D08','concurrent_external_disk_write_is_not_overwritten',async()=>{
   await put('conflict/disk.py','value = 1\n');const p=await prepare([{path:'conflict/disk.py',operation:'edit',content:'value = 2\n'}]);await fs.writeFile(path.join(root,'conflict/disk.py'),'external = 3\n');await assert.rejects(controller.apply(p.proposalId,false),/Конфликт/);assert.equal((await disk('conflict/disk.py')).toString(),'external = 3\n');return {externalBytesPreserved:true};
  });
  await check('D08','prescribed_dirty_fixture_preserves_staged_index_disk_buffer_and_untracked',async()=>{
   const name='dirty-fixture/tracked.txt';await fs.writeFile(path.join(root,name),dirtyFixture.disk);await put('dirty-fixture/untracked.txt',dirtyFixture.untracked);const doc=await vscode.workspace.openTextDocument(uri(name));await replace(doc,dirtyFixture.buffer);
   const p=await prepare([{path:name,operation:'edit',content:dirtyFixture.buffer+'agent change\r\n'}]);await controller.apply(p.proposalId,false);assert.equal((await disk(name)).toString(),dirtyFixture.disk);await controller.undo();assert.equal(doc.getText(),dirtyFixture.buffer);assert(doc.isDirty);assert.equal((await disk(name)).toString(),dirtyFixture.disk);assert.equal((await disk('dirty-fixture/untracked.txt')).toString(),dirtyFixture.untracked);assert.equal(git(['show',':dirty-fixture/tracked.txt']),dirtyFixture.index);assert.equal(sha(await disk('.git/index')),indexBefore);return {fixtureSha256:sha(await fs.readFile(path.join(process.env.MANGO_FILE_FIXTURES,'fixture-dirty/scenario.json'))),buffer:doc.getText(),disk:dirtyFixture.disk,staged:git(['show',':dirty-fixture/tracked.txt']),indexUnchanged:true};
  });
  if(process.platform==='win32'){
  await check('D08','windows_explicit_acl_survives_delete_undo',async()=>{
   const name='acl/protected.txt';await put(name,'ACL checkpoint\r\n');cp.execFileSync('icacls.exe',[path.join(root,name),'/inheritance:d'],{windowsHide:true});
   const before=readAcl(name);
   const p=await prepare([{path:name,operation:'delete'}]);await controller.apply(p.proposalId,false);await controller.undo();const after=readAcl(name);assert.equal(after,before,'Windows explicit ACL changed after delete/Undo');return {before,after,bytes:sha(await disk(name))};
  });
  await check('D08','concurrent_permissions_change_blocks_delete',async()=>{
   const name='acl/concurrent.txt';await put(name,'user permissions\n');const p=await prepare([{path:name,operation:'delete'}]);cp.execFileSync('icacls.exe',[path.join(root,name),'/inheritance:d'],{windowsHide:true});const changed=readAcl(name);await assert.rejects(controller.apply(p.proposalId,false),/права/);assert.equal(readAcl(name),changed);assert.equal((await disk(name)).toString(),'user permissions\n');return {concurrentAclPreserved:true};
  });
  await check('D08','second_file_denied_real_windows_lock_and_recovery',async()=>{
   await put('partial/locked.txt','locked original\r\n');const lockScript=path.join(root,'hold-file.ps1'),ready=path.join(root,'lock-ready'),release=path.join(root,'lock-release');
   await fs.writeFile(lockScript,"param([string]$File,[string]$Ready,[string]$Release)\n$h=[IO.File]::Open($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)\ntry{[IO.File]::WriteAllText($Ready,'ready');while(-not(Test-Path -LiteralPath $Release)){Start-Sleep -Milliseconds 50}}finally{$h.Dispose()}\n");
   const lock=cp.spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',lockScript,'-File',path.join(root,'partial/locked.txt'),'-Ready',ready,'-Release',release],{windowsHide:true,stdio:'ignore'});
   try{
    for(let i=0;i<100;i++){try{await fs.access(ready);break;}catch{await wait(50);}}await fs.access(ready);
    const p=await prepare([{path:'partial/first.txt',operation:'create',content:'first\n'},{path:'partial/locked.txt',operation:'delete'},{path:'partial/third.txt',operation:'create',content:'third\n'}]);
    let failure;try{await controller.apply(p.proposalId,false);}catch(e){failure=String(e.message);}assert(failure,'Locked second-file deletion unexpectedly succeeded');
    const journalPath=path.join(controller.context.globalStorageUri.fsPath,'operations',p.proposalId+'.json');const journal=JSON.parse(await fs.readFile(journalPath,'utf8'));assert(['prepared','recovery_required'].includes(journal.state));assert.equal((await disk('partial/locked.txt')).toString(),'locked original\r\n');
    const partialBefore=await fs.readdir(path.join(root,'partial'));await fs.writeFile(release,'release');await new Promise(r=>lock.once('exit',r));
    const quick=mangoApi.window.showQuickPick,warn=mangoApi.window.showWarningMessage;
    let confirmed=false,selected=false;
    try{mangoApi.window.showQuickPick=async choices=>{selected=true;return choices.find(x=>x.label===p.proposalId);};mangoApi.window.showWarningMessage=async()=>{confirmed=true;return 'Восстановить';};await controller.recover();}finally{mangoApi.window.showQuickPick=quick;mangoApi.window.showWarningMessage=warn;}
    assert(selected&&confirmed,'Recovery dialogs were not answered by the explicit automation proxy');
    assert.deepEqual(await fs.readdir(path.join(root,'partial')),['locked.txt']);assert.equal((await disk('partial/locked.txt')).toString(),'locked original\r\n');assert.equal(sha(await disk('.git/index')),indexBefore);return {failure,partialBefore,journalBefore:journal.state,journalAfter:JSON.parse(await fs.readFile(journalPath,'utf8')).state,confirmation:'Automated exact recovery dialog response',indexUnchanged:true};
   }finally{await fs.writeFile(release,'release');}
  });
  }else{
   report.notApplicable=['Windows NTFS ACL','Windows ACL change','Windows exclusive file lock'];
   await check('D08','posix_mode_survives_delete_undo',async()=>{
     const name='mode/restricted.txt';await put(name,'sample');await fs.chmod(path.join(root,name),0o640);
     const p=await prepare([{path:name,operation:'delete'}]);
     await controller.apply(p.proposalId,false);await controller.undo();
     assert.equal(readAcl(name)&0o777,0o640);return {mode:'0640'};
   });
  }
  await check('D04','git_diff_search_terminal_commands',async()=>{
   const gitExt=vscode.extensions.getExtension('vscode.git');await gitExt.activate();const repo=await gitExt.exports.getAPI(1).openRepository(vscode.Uri.file(root));assert(repo);await fs.writeFile(path.join(root,'index.txt'),'index changed\n');await repo.status();const diff=await repo.diffWithHEAD('index.txt');assert(diff.includes('index changed'));assert((await vscode.workspace.findFiles('**/utf8-lf.txt')).length===1);
   await new Promise((resolve,reject)=>{let terminal;const timer=setTimeout(()=>reject(Error('Terminal timeout')),15000);const listener=vscode.window.onDidCloseTerminal(t=>{if(t===terminal){clearTimeout(timer);listener.dispose();try{assert.equal(t.exitStatus.code,0);resolve();}catch(e){reject(e);}}});terminal=vscode.window.createTerminal({name:'File acceptance',shellPath:process.platform==='win32'?process.env.ComSpec:'/bin/sh',shellArgs:process.platform==='win32'?['/d','/c','exit','0']:['-c','exit 0']});terminal.show();});return {gitDiff:diff,search:true,nativeTerminal:true,keyboard:'NOT TESTED'};
  });
  await check('D17','typescript_python_builtin_language_features',async()=>{
   const ids=['mango.mango-assistant','vscode.typescript-language-features','vscode.typescript','vscode.python','vscode.git'];const components=[];for(const id of ids){const ext=vscode.extensions.getExtension(id);assert(ext,'Missing '+id);await ext.activate();components.push({id,version:ext.packageJSON.version,license:ext.packageJSON.license||'upstream MIT',active:ext.isActive});}
   const ts=await put('language/sample.ts','const message: string = 123;\nmessage.toUpperCase();\n');await vscode.window.showTextDocument(ts);for(let i=0;i<100&&!vscode.languages.getDiagnostics(ts.uri).length;i++)await wait(100);const diagnostics=vscode.languages.getDiagnostics(ts.uri);assert(diagnostics.some(d=>d.severity===vscode.DiagnosticSeverity.Error));const py=await put('language/sample.py','def hello(name):\n    return name.upper()\n');assert.equal(py.languageId,'python');return {components,typescriptErrors:diagnostics.map(d=>({message:d.message,code:d.code})),python:'Built-in syntax/language identification only; no Python LSP or debugger claimed'};
  });
 }catch(e){report.error=String(e.stack);}
 finally{report.completedAt=new Date().toISOString();report.status=!report.error&&report.results.every(r=>r.status==='PASS')?'PASS':'FAIL';await save();}
 if(report.status!=='PASS')throw Error('Native file acceptance contains failures: '+reportFile);
};

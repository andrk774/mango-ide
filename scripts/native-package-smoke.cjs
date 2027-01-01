'use strict';
// Runs in the final Mango binary via a separate, empty development probe extension.
// Mango itself must be loaded from resources/app/extensions, never the checkout.
const vscode=require('vscode'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
exports.run=async function(){
 const root=vscode.workspace.workspaceFolders[0].uri.fsPath,results=[];
 const report={scope:'Standalone package smoke; not full D03-D19 acceptance',readyAt:Date.now(),version:vscode.version,appRoot:vscode.env.appRoot,appName:vscode.env.appName,runtimeExecutable:process.execPath,platform:process.platform,arch:process.arch,results};
 const check=async(name,fn)=>{await fn();results.push({name,status:'PASS'});};
 try{
  const extension=vscode.extensions.getExtension('mango.mango-assistant');
  await check('bundled_mango_activation',async()=>{
   if (process.platform === 'win32') {
     const product = JSON.parse(await fs.readFile(path.join(vscode.env.appRoot, 'product.json'), 'utf8'));
     report.gallery = product.extensionsGallery?.serviceUrl;
     assert.equal(report.gallery, 'https://open-vsx.org/vscode/gallery');
     report.language = vscode.env.language;
     assert.equal(report.language, 'ru', 'Unexpected editor locale');
     const manifest = JSON.parse(await fs.readFile(path.join(vscode.env.appRoot, 'extensions', 'mango-ru', 'package.json'), 'utf8'));
     assert.equal(manifest.contributes.localizations[0].languageId, 'ru');
   }
   assert(extension,'Built-in Mango missing');
   const relative=path.relative(path.join(vscode.env.appRoot,'extensions'),extension.extensionPath);
   assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Mango was loaded outside packaged extensions');
   await extension.activate();assert(extension.isActive);assert.match(vscode.env.appName,/Mango/);
   assert(!vscode.extensions.all.some(e=>/\.copilot(?:-chat)?$/i.test(e.id)),'Unexpected bundled Copilot extension');
   assert(!vscode.extensions.getExtension('vscode.microsoft-authentication'),'Microsoft sign-in extension must not be bundled');
   assert.equal(vscode.workspace.getConfiguration('chat').get('disableAIFeatures'),true,'Upstream AI must be disabled by default');
   assert.equal(vscode.workspace.getConfiguration('chat').get('copilotCliCommand.enabled'),false,'Upstream Copilot CLI must be disabled by default');
   await vscode.commands.executeCommand('mango.open');
   assert((await vscode.commands.getCommands()).includes('mango.codexReview'),'Codex review command missing');
   assert((await vscode.commands.getCommands()).includes('mango.workbench'),'Workbench command missing');
   assert((await vscode.commands.getCommands()).includes('mango.chooseAssistant'),'Assistant selector missing');
   await vscode.commands.executeCommand('mango.workbench');
   await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
   report.assistantCommands = [];
   for (const id of ['mango.tools.ai', 'mango.team11']) {
     assert((await vscode.commands.getCommands()).includes(id), id);
     await vscode.commands.executeCommand(id);
     report.assistantCommands.push(id);
     await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
   }
   const sdk=await import(require('node:url').pathToFileURL(path.join(extension.extensionPath,'node_modules/@openai/codex-sdk/dist/index.js')).href);
   assert.equal(typeof sdk.Codex,'function','Packaged Codex SDK cannot be imported');
   const platformFolder={win32:'x86_64-pc-windows-msvc',linux:'x86_64-unknown-linux-musl'}[process.platform];
   if(platformFolder){
    const cli=path.join(extension.extensionPath,'node_modules/@openai','codex-'+process.platform+'-'+process.arch,'vendor',platformFolder,'bin',process.platform==='win32'?'codex.exe':'codex');
    const version=cp.execFileSync(cli,['--version'],{encoding:'utf8',timeout:15000,windowsHide:true}).trim();
    assert.match(version,/codex.*0\.174\.0/);report.codexRuntime=version;
   }
   report.extensionPath=extension.extensionPath;
  });
  const {Assistant}=require(path.join(extension.extensionPath,'extension.js'));
  const file=path.join(root,'sample.py'),uri=vscode.Uri.file(file);
  await fs.writeFile(file,'answer = 1\n');
  const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand('mango.artex');
  report.assistantCommands.push('mango.artex');
  await vscode.commands.executeCommand('mango.open');
  const assistant=new Assistant({globalStorageUri:vscode.Uri.file(path.join(root,'.smoke-state'))});assistant.mode='auto';
  await check('review_apply_and_undo',async()=>{
   assistant.requestBuffers={'sample.py':{text:doc.getText(),version:doc.version}};
   const p=await assistant.prepare({changes:[{path:'sample.py',operation:'write',content:'answer = 2\n'}]});
   assert.equal(await fs.readFile(file,'utf8'),'answer = 1\n');
   await assistant.apply(p.proposalId,false);assert.equal(doc.getText(),'answer = 2\n');
   assert.equal(await fs.readFile(file,'utf8'),'answer = 1\n');
   await assistant.undo();assert.equal(doc.getText(),'answer = 1\n');
  });
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await check('case_rename_and_undo',async()=>{
   const clean=await vscode.workspace.openTextDocument(uri);assistant.requestBuffers={'sample.py':{text:clean.getText(),version:clean.version}};
   const p=await assistant.prepare({changes:[{path:'sample.py',operation:'rename',to:'Sample.py'}]});
   await assistant.apply(p.proposalId,false);assert((await fs.readdir(root)).includes('Sample.py'));
   await assistant.undo();assert((await fs.readdir(root)).includes('sample.py'));
  });
  await check('workspace_file_search',async()=>{assert((await vscode.workspace.findFiles('**/sample.py')).some(f=>f.fsPath===file));});
  await check('git_native_extension',async()=>{
   cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
   const git=vscode.extensions.getExtension('vscode.git');assert(git);await git.activate();
   const api=git.exports.getAPI(1),repository=await api.openRepository(vscode.Uri.file(root));assert(repository);
   await repository.status();assert([...repository.state.untrackedChanges,...repository.state.workingTreeChanges].some(c=>c.uri.fsPath===file));
  });
  await check('github_integration_preserved',async()=>{
   for(const id of ['vscode.github','vscode.github-authentication']){
    const github=vscode.extensions.getExtension(id);assert(github,'GitHub integration missing: '+id);
    await github.activate();assert(github.isActive);
   }
   // Silent lookup verifies provider registration without requesting sign-in or creating a session.
   await vscode.authentication.getSession('github',['repo'],{silent:true});
  });
  await check('native_terminal_exit',async()=>{
   await new Promise((resolve,reject)=>{
    let terminal;const timer=setTimeout(()=>{listener.dispose();terminal?.dispose();reject(Error('Terminal did not exit within 15s'));},15000);
    const listener=vscode.window.onDidCloseTerminal(t=>{if(t!==terminal)return;clearTimeout(timer);listener.dispose();try{assert.equal(t.exitStatus?.code,0);resolve();}catch(e){reject(e);}});
    terminal=vscode.window.createTerminal({name:'Mango package smoke',shellPath:process.env.ComSpec||'C:\\Windows\\System32\\cmd.exe',shellArgs:['/d','/c','exit','0']});terminal.show();
   });
  });
 }catch(error){report.error=String(error.stack);throw error;}
 finally{await fs.writeFile(path.join(root,'package-smoke.json'),JSON.stringify(report,null,2)+'\n');}
};

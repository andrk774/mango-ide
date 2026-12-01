'use strict';
const vscode=require('vscode');const fs=require('node:fs/promises');const path=require('node:path');const assert=require('node:assert/strict');const {Assistant}=require('../extension');
exports.run=async function(){
  const root=vscode.workspace.workspaceFolders[0].uri.fsPath;const evidence=path.join(root,'native-evidence.json');const results=[];
  try{
    const uri=vscode.Uri.file(path.join(root,'sample.py'));await fs.writeFile(uri.fsPath,'answer = 1\n');const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc);
    const assistant=new Assistant({globalStorageUri:vscode.Uri.file(path.join(root,'.state'))});assistant.mode='auto';assistant.requestBuffers={'sample.py':{text:doc.getText(),version:doc.version}};
    const {proposalId}=await assistant.prepare({summary:'Native editor smoke',changes:[{path:'sample.py',operation:'write',content:'answer = 2\n'}]});
    await assistant.apply(proposalId,false);assert.equal(doc.getText(),'answer = 2\n');assert.equal(await fs.readFile(uri.fsPath,'utf8'),'answer = 1\n');results.push({name:'workspace_edit_unsaved',status:'PASS'});
    await assistant.undo();assert.equal(doc.getText(),'answer = 1\n');results.push({name:'undo_restores_buffer',status:'PASS'});
    assistant.requestBuffers={'sample.py':{text:doc.getText(),version:doc.version}};const next=await assistant.prepare({changes:[{path:'sample.py',operation:'write',content:'answer = 3\n'}]});
    const edit=new vscode.WorkspaceEdit();edit.insert(uri,new vscode.Position(0,0),'# user\n');assert.equal(await vscode.workspace.applyEdit(edit),true);await assert.rejects(assistant.apply(next.proposalId,false),/Конфликт/);assert.ok(doc.getText().startsWith('# user'));results.push({name:'user_conflict_preserved',status:'PASS'});
    assistant.stop();await assert.rejects(assistant.apply(next.proposalId,false),/остановлена/);results.push({name:'cancel_fences_apply',status:'PASS'});
    const extension=vscode.extensions.getExtension('mango.mango-assistant');assert.ok(extension);await extension.activate();assert.ok(extension.isActive);results.push({name:'extension_activated',status:'PASS'});
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    const renameDoc=await vscode.workspace.openTextDocument(uri);assistant.cancelled=false;assistant.requestBuffers={'sample.py':{text:renameDoc.getText(),version:renameDoc.version}};const renamed=await assistant.prepare({changes:[{path:'sample.py',operation:'rename',to:'Sample.py'}]});await assistant.apply(renamed.proposalId,false);assert.ok((await fs.readdir(root)).includes('Sample.py'));await assistant.undo();assert.ok((await fs.readdir(root)).includes('sample.py'));results.push({name:'case_only_rename_and_undo',status:'PASS'});
    await fs.writeFile(evidence,JSON.stringify({host:'Microsoft VS Code development host; NOT Mango packaged acceptance',version:vscode.version,platform:process.platform,arch:process.arch,results},null,2));
  }catch(error){await fs.writeFile(evidence,JSON.stringify({results,error:String(error.stack)},null,2));throw error;}
};

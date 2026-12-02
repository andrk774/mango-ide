'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
exports.activate=async()=>{
 const vscode=require('vscode'),work=process.env.MANGO_RENDERER_WORK;
 assert(work,'Missing isolated renderer probe directory');
 const recovery=await fs.stat(path.join(work,'crash-requested')).then(()=>true,()=>false);
 const phase=recovery?'recovered':'initial',report={phase,apiRequests:0,startedAt:new Date().toISOString(),status:'RUNNING'};
 try{
  const project=vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert(project,'Isolated workspace is missing');
  const expectedProject=await fs.realpath(path.join(work,'project')),actualProject=await fs.realpath(project);
  assert.equal(path.relative(expectedProject,actualProject),'','Workspace differs from isolated renderer project');
  report.workspace={actual:actualProject,expected:expectedProject,comparison:'realpath plus platform-aware path.relative equality'};
  const file=path.join(project,'renderer-buffer.txt'),disk='saved before crash\n',dirty='unsaved before renderer crash\n';
  assert.equal(await fs.readFile(file,'utf8'),disk);
  const document=await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(document);
  if(!recovery){const edit=new vscode.WorkspaceEdit();edit.replace(document.uri,new vscode.Range(0,0,document.lineCount,0),dirty);assert(await vscode.workspace.applyEdit(edit));}
  assert.equal(document.getText(),dirty,'Dirty text was not retained across renderer recreation');
  assert.equal(document.isDirty,true);
  await vscode.commands.executeCommand('mango.open');
  if(!recovery)await new Promise(r=>setTimeout(r,3500));
  report.document={dirty:true,bufferSha256:hash(document.getText()),diskSha256:hash(await fs.readFile(file)),backupSetting:vscode.workspace.getConfiguration('files').get('hotExit')};
  report.status='PASS';
 }catch(error){report.status='FAIL';report.error=error.stack;}
 report.completedAt=new Date().toISOString();
 await fs.writeFile(path.join(work,phase+'-ready.json'),JSON.stringify(report,null,2)+'\n');
 const timer=setInterval(async()=>{try{await fs.stat(path.join(work,'stop'));clearInterval(timer);await vscode.commands.executeCommand('workbench.action.quit');}catch{}},200);
};

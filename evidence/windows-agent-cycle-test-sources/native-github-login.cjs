'use strict';
// Interactive read-only login verification in an isolated final-package profile.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
exports.run=async function(vscode){
 assert(vscode?.authentication,'Pass the activating probe extension API to preserve its authentication identity');
 const reportFile=process.env.MANGO_GITHUB_REPORT;assert(reportFile,'Evidence destination required');
 const report={startedAt:new Date().toISOString(),appName:vscode.env.appName,appRoot:vscode.env.appRoot,executable:process.execPath,status:'AWAITING_USER',scope:'GitHub device authorization and read-only /user request in isolated package profile; no repository writes'};
 const save=async()=>{await fs.mkdir(path.dirname(reportFile),{recursive:true});await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');};
 await save();
 try{
  const extension=vscode.extensions.getExtension('vscode.github-authentication');assert(extension);await extension.activate();
  await vscode.workspace.getConfiguration('github-authentication').update('preferDeviceCodeFlow',true,vscode.ConfigurationTarget.Global);
  const session=await vscode.authentication.getSession('github',['read:user'],{createIfNone:true});assert(session,'GitHub authorization not completed');
  const response=await fetch('https://api.github.com/user',{headers:{Authorization:'Bearer '+session.accessToken,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(30000)});
  report.httpStatus=response.status;if(!response.ok)throw Error('GitHub user verification returned HTTP '+response.status);
  const user=await response.json();assert.equal(typeof user.login,'string');assert.equal(typeof user.id,'number');
  const again=await vscode.authentication.getSession('github',['read:user'],{silent:true});assert(again,'Authorized session unavailable to silent lookup');
  report.status='PASS';report.account={login:user.login,id:user.id};report.sessionRestoredWithoutPrompt=again.account.id===session.account.id;report.scopes=session.scopes;
 }catch(error){report.status='FAIL';report.error=String(error.message).replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+)\b/g,'[REDACTED]');throw Error(report.error);}
 finally{report.completedAt=new Date().toISOString();await save();}
};

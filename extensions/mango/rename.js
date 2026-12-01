'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {safePath,hash}=require('./policy');
const caseOnly=(from,to)=>from!==to&&from.toLowerCase()===to.toLowerCase();
async function exact(root,name){return (await fs.readdir(path.dirname(path.join(root,name)))).includes(path.basename(name));}
async function check(root,name,digest){await safePath(root,name);if(!await exact(root,name))throw Error('Rename source spelling changed');if(hash(await fs.readFile(path.join(root,name)))!==digest)throw Error('Rename content conflict');}
async function step(vscode,root,from,to,digest){
 await check(root,from,digest);await safePath(root,to,true);
 try{await fs.lstat(path.join(root,to));throw Error('Rename destination occupied');}catch(e){if(e.code!=='ENOENT')throw e;}
 const uri=vscode.Uri.file(path.join(root,from));const doc=vscode.workspace.textDocuments.find(d=>d.uri.fsPath.toLowerCase()===uri.fsPath.toLowerCase());
 if(doc?.isDirty)throw Error('Rename source has unsaved changes');
 // WorkspaceEdit canonicalizes target URI casing to its cached old spelling.
 // The editor filesystem API preserves the explicitly requested spelling.
 await vscode.workspace.fs.rename(uri,vscode.Uri.file(path.join(root,to)),{overwrite:false});
 await check(root,to,digest);if(await exact(root,from))throw Error('Editor did not confirm rename; recovery required');
}
async function stagedRename(vscode,root,from,to,digest,record,save){
 if(path.dirname(from)!==path.dirname(to))throw Error('Case-only parent-directory rename is not supported');
 if(!record){record={from,to,temp:path.posix.join(path.posix.dirname(from),'.mango-rename-'+crypto.randomUUID()),digest,stage:'prepared'};await save(record);}
 await step(vscode,root,from,record.temp,digest);record.stage='temporary';await save(record);
 await step(vscode,root,record.temp,to,digest);record.stage='complete';await save(record);
 return record;
}
async function recoverRename(vscode,root,record,save){
 if(!record||!caseOnly(record.from,record.to)||path.dirname(record.from)!==path.dirname(record.to)||path.dirname(record.temp)!==path.dirname(record.from)||!/^\.mango-rename-[a-f0-9-]+$/.test(path.basename(record.temp))||!/^[a-f0-9]{64}$/.test(record.digest))throw Error('Invalid rename recovery record');
 const found=[];for(const name of [record.from,record.temp,record.to]){await safePath(root,name,true);if(await exact(root,name))found.push(name);}
 if(found.length!==1)throw Error('Ambiguous rename recovery state');
 await check(root,found[0],record.digest);
 if(found[0]===record.from)return;
 if(found[0]===record.to){await step(vscode,root,record.to,record.temp,record.digest);record.stage='recovering';await save(record);}
 await step(vscode,root,record.temp,record.from,record.digest);record.stage='recovered';await save(record);
}
module.exports={caseOnly,exact,stagedRename,recoverRename};

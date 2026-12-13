'use strict';
const {execFile}=require('node:child_process');
function git(root,args){return new Promise((resolve,reject)=>execFile('git',['-c','core.quotepath=false',...args],{cwd:root,timeout:15000,maxBuffer:2*1024*1024,windowsHide:true},(error,stdout)=>error?reject(Error('Git не смог прочитать состояние проекта')):resolve(stdout)));}
async function identity(root){
 const [sha,branch,remote]=await Promise.all([git(root,['rev-parse','HEAD']),git(root,['branch','--show-current']),git(root,['remote','get-url','origin']).catch(()=> '')]);
 const commit=sha.trim();if(!/^[a-f0-9]{40,64}$/.test(commit)||!branch.trim())throw Error('Для передачи выберите локальную ветку с commit');
 const match=remote.trim().replace(/\.git$/,'').match(/(?:[:/])([\w.-]+\/[\w.-]+)$/);
 return {source_sha:commit,branch:branch.trim(),repo:match?.[1]||''};
}
async function committedContext(root,workspace,names,sha){
 if(!/^[a-f0-9]{40,64}$/.test(sha))throw Error('Нужен точный commit');
 const files=[];for(const name of [...new Set(names)]){const file=await workspace.read(name),committed=await git(root,['show',sha+':'+name]);if(file.dirty||file.text.replace(/\r\n/g,'\n')!==committed.replace(/\r\n/g,'\n'))throw Error('Перед передачей сохраните и опубликуйте commit для '+name);files.push({...file,text:committed});}return files;
}
async function changes(root){return git(root,['diff','--no-ext-diff','--no-textconv','--unified=0','HEAD','--']).catch(()=> '');}
module.exports={git,identity,committedContext,changes};

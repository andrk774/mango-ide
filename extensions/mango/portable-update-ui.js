'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{execFile,spawn}=require('node:child_process');
async function nodePath(v,installation){
 let binary=v.workspace.getConfiguration('mango').get('updaterNodePath','');
 if(!binary)binary=await new Promise(resolve=>execFile('node',['-p','process.execPath'],{timeout:5000,maxBuffer:8192,windowsHide:true},(error,output)=>resolve(error?'':output.trim())));
 if(!binary){const choice=await v.window.showOpenDialog({canSelectMany:false,title:'Node.js 24 вне каталога Mango IDE — для обновления после закрытия редактора'});if(!choice?.[0])return;binary=choice[0].fsPath;}
 binary=await fs.realpath(binary);const relative=path.relative(installation,binary);if(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))throw Error('Updater должен использовать Node.js вне обновляемого приложения');
 const version=await new Promise((resolve,reject)=>execFile(binary,['--version'],{timeout:5000,maxBuffer:8192,windowsHide:true},(error,output)=>error?reject(Error('Node.js недоступен')):resolve(output.trim())));
 if(!/^v24\./.test(version))throw Error('Для updater требуется Node.js 24');return binary;
}
async function launch(v,context,journal,action,{spawnChild=spawn}={}){
 const updater=require('./portable-update'),p=await updater.paths(journal),binary=await nodePath(v,p.installation);if(!binary)return;
 const current=path.resolve(v.env.appRoot,'../..');if(await fs.realpath(current)!==await fs.realpath(p.installation))throw Error('Откройте переносимую установку, для которой подготовлен журнал');
 const pid=Number(process.env.VSCODE_PID);if(!Number.isInteger(pid)||pid<1)throw Error('Редактор не предоставил PID. Закройте его и запустите portable-update-cli.js с --editor-closed по инструкции. Журнал: '+journal);
 const runner=path.join(p.work,'runner');await fs.mkdir(runner,{recursive:true,mode:0o700});for(const file of ['portable-update.js','portable-update-cli.js'])await fs.copyFile(path.join(__dirname,file),path.join(runner,file));
 if(await v.window.showWarningMessage((action==='apply'?'Применить подготовленное обновление':'Вернуться к предыдущей версии')+' после закрытия всех окон Mango IDE? Настройки сохраняются, при ошибке запуска новая версия откатывается. Сохраните открытые файлы.',{modal:true},'Закрыть и продолжить')!=='Закрыть и продолжить')return;
 const env={...process.env};for(const key of Object.keys(env))if(/^VSCODE_/i.test(key)||key.toUpperCase()==='NODE_OPTIONS')delete env[key];
 const child=spawnChild(binary,[path.join(runner,'portable-update-cli.js'),action,journal,'--wait-pid',String(pid)],{cwd:runner,env,detached:true,stdio:'ignore',windowsHide:true});await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();await v.commands.executeCommand('workbench.action.quit');
}
async function prepare(v,context,archive,sha256){
 if(!['win32','linux'].includes(process.platform))throw Error('Portable updater сейчас поддерживает Windows и Linux');
 const installation=path.resolve(v.env.appRoot,'../..');
 const value=await v.window.withProgress({location:v.ProgressLocation.Notification,title:'Проверка и подготовка portable-обновления'},()=>require('./portable-update').prepare({installation,archive,sha256}));
 await context.globalState.update('mango.portableUpdateJournal',value.journal);return launch(v,context,value.journal,'apply');
}
async function rollback(v,context){const journal=context.globalState.get('mango.portableUpdateJournal');if(!journal)throw Error('Нет сохранённой portable-транзакции');return launch(v,context,journal,'rollback');}
module.exports={nodePath,launch,prepare,rollback};

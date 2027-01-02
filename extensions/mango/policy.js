'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function relativeName(name){
  if(typeof name!=='string'||!name||name.length>512||/[\\:\x00-\x1f]/.test(name)||name.startsWith('/')||name.split('/').some(x=>!x||x==='.'||x==='..'||/[. ]$/.test(x)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x))) throw new Error('Недопустимый путь');
  if(name.split('/').some(x=>/^\.env(?:\.|$)|^\.git$|^\.ssh$|^(credentials|id_rsa|id_ed25519)$/i.test(x))||/\.(pem|p12|key)$/i.test(name))throw new Error('Секретный путь исключён');
  return name;
}
async function safePath(root,name,allowMissing=false){
  relativeName(name);const base=await fs.realpath(root);let current=base;
  for(const part of name.split('/')){
    current=path.join(current,part);
    let stat;try{stat=await fs.lstat(current);}catch(e){if(allowMissing&&e.code==='ENOENT')continue;throw e;}
    if(stat.isSymbolicLink()||stat.isFile()&&stat.nlink>1)throw new Error('Ссылки не разрешены');
    const actual=await fs.realpath(current);const relative=path.relative(base,actual);
    if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('Путь вне проекта');
  }
  return current;
}
function validateProposal(value){
  if(!value||!Array.isArray(value.files)||value.files.length<1||value.files.length>24)throw new Error('Некорректное предложение');
  const seen=new Set();let bytes=0;
  const files=value.files.map(file=>{
    const name=relativeName(file.path);if(seen.has(name.toLocaleLowerCase()))throw new Error('Коллизия имён');seen.add(name.toLocaleLowerCase());
    const operation=file.operation||'edit';if(!['edit','create','delete','rename'].includes(operation))throw new Error('Неизвестная операция');
    if(operation!=='delete'&&operation!=='rename'&&typeof file.content!=='string')throw new Error('Нет содержимого');
    if(operation==='rename'){relativeName(file.to);const target=file.to.toLowerCase();if(file.to===name||seen.has(target)&&target!==name.toLowerCase())throw new Error('Коллизия назначения');seen.add(target);}
    bytes+=Buffer.byteLength(file.content||'');if(bytes>1024*1024)throw new Error('Слишком большое изменение');
    return {path:name,operation,content:file.content,to:file.to};
  });
  return {files,summary:String(value.summary||'Изменения проекта').slice(0,500)};
}
const sensitive=name=>/^(?:\.vscode|\.github|\.gitea)\/|(?:^|\/)(?:package\.json|Makefile|Dockerfile|\.mangoignore)$/.test(name);
async function assertRenameTarget(root,from,to){await safePath(root,to,true);if(from!==to&&from.toLowerCase()===to.toLowerCase()){if(path.dirname(from)!==path.dirname(to))throw Error('Parent directory case rename is unsupported');const names=await fs.readdir(path.dirname(path.join(root,from)));if(!names.includes(path.basename(from))||names.includes(path.basename(to)))throw Error('Case rename collision');return;}try{await fs.stat(path.join(root,to));throw new Error('Целевой файл уже существует');}catch(e){if(e.code!=='ENOENT')throw e;}}
function parseMessage(value){
  if(!value||value.version!==1||typeof value.taskId!=='string'||! /^[a-zA-Z0-9-]{1,80}$/.test(value.taskId)||typeof value.requestId!=='string'||! /^[a-zA-Z0-9-]{1,80}$/.test(value.requestId))throw new Error('Некорректный протокол');
  if(!['ready','reload','configure','profiles','keyoneday','team11','workbench','selectChanges','send','artex','mango','artexRun','stop','mode','diff','apply','undo','clear'].includes(value.type))throw new Error('Неизвестное действие');
  if(['keyoneday','profiles'].includes(value.type)&&Object.keys(value).some(k=>!['version','taskId','requestId','type'].includes(k)))throw Error('Данные подключения вводятся только в редакторе');
  if(value.type==='send'&&(typeof value.prompt!=='string'||value.prompt.length>8000||!value.prompt.trim()))throw new Error('Пустой или слишком длинный запрос');
  if(value.type==='artexRun'&&(typeof value.prompt!=='string'||value.prompt.length>8000||typeof value.binding!=='string'||typeof value.kind!=='string'||(value.skill!==undefined&&(typeof value.skill!=='string'||value.skill.length>60))))throw Error('Некорректная задача Artex');
  return value;
}
module.exports={hash,relativeName,safePath,validateProposal,sensitive,parseMessage,assertRenameTarget};

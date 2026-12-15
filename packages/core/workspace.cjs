'use strict';
const fs=require('node:fs/promises'), path=require('node:path'), crypto=require('node:crypto');
const DENIED=new Set(['.git','.vscode','.ssh','node_modules','dist','build','__pycache__','.venv','venv','credentials','id_rsa','id_ed25519']);
function safeRelative(value){
 if(typeof value!=='string'||!value||value.length>1024||/[\\:\x00-\x1f]/.test(value)||path.posix.isAbsolute(value))throw Error('Unsafe relative path');
 const parts=value.split('/');
 if(parts.some(p=>!p||p==='.'||p==='..'||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw Error('Unsafe path segment');
 if(parts.some(p=>DENIED.has(p.toLowerCase())||p.toLowerCase().startsWith('.env'))||/\.(pem|key|p12|pfx)$/i.test(value))throw Error('Excluded path');
 return value;
}
function redact(text,secrets=[]){
 let value=String(text);for(const s of secrets)if(s)value=value.split(s).join('[REDACTED]');
 return value.replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_[\w]{15,})\b/g,'[REDACTED]').replace(/((?:password|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*)[^\s,;]+/gi,'$1[REDACTED]').replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,'[REDACTED PRIVATE KEY]');
}
function glob(pattern){return new RegExp('^'+pattern.split('**').map(x=>x.split('*').map(y=>y.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\?/g,'.')).join('[^/]*')).join('.*')+'(?:/.*)?$');}
class Workspace{
 constructor(root,{buffers=async()=>({}),maxBytes=256*1024,maxFiles=4096,secrets=[]}={}){this.root=path.resolve(root);this.buffers=buffers;this.maxBytes=maxBytes;this.maxFiles=maxFiles;this.secrets=secrets;}
 async initialize(){const stat=await fs.lstat(this.root);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Workspace root must be a regular directory');this.realRoot=await fs.realpath(this.root);return this;}
 async resolve(relative,{missing=false}={}){
  safeRelative(relative);if(!this.realRoot)await this.initialize();
  let current=this.root;const parts=relative.split('/');
  for(let i=0;i<parts.length;i++){current=path.join(current,parts[i]);let st;try{st=await fs.lstat(current);}catch(e){if(missing&&e.code==='ENOENT'&&i===parts.length-1)return current;throw e;}
   if(st.isSymbolicLink()||(st.isFile()&&st.nlink!==1))throw Error('Links are excluded');
   const real=await fs.realpath(current),rel=path.relative(this.realRoot,real);if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Outside workspace');
  }return current;
 }
 async ignores(){try{const filename=await this.resolve('.mangoignore');const st=await fs.stat(filename);if(st.size>16384)throw Error('Ignore file too large');const text=await fs.readFile(filename,'utf8');return text.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#')).map(s=>{if(s.startsWith('!'))throw Error('Negated mangoignore rules are not supported');return glob(s.replace(/^\//,'').replace(/\/$/,''));});}catch(e){if(e.code==='ENOENT')return [];throw e;}}
 async list(){const ignored=await this.ignores(),files=[];let visited=0;const walk=async(dir)=>{for(const e of await fs.readdir(dir,{withFileTypes:true})){if(++visited>this.maxFiles*4)throw Error('Workspace traversal limit exceeded');const rel=path.relative(this.root,path.join(dir,e.name)).split(path.sep).join('/');try{safeRelative(rel);}catch{continue;}if(ignored.some(p=>p.test(rel)))continue;if(e.isSymbolicLink())continue;const full=await this.resolve(rel);if(e.isDirectory())await walk(full);else if(e.isFile()){files.push(rel);if(files.length>this.maxFiles)throw Error('File count limit exceeded');}}};await this.initialize();await walk(this.root);return files.sort();}
 async read(relative,{overlay=true}={}){
  const ignored=await this.ignores();if(ignored.some(p=>p.test(relative)))throw Error('Ignored file');
  const full=await this.resolve(relative);const handle=await fs.open(full,'r');let bytes,initial;
  try{initial=await handle.stat();if(!initial.isFile()||initial.nlink!==1||initial.size>this.maxBytes)throw Error('File exceeds context limit or is not regular');bytes=await handle.readFile();const after=await handle.stat();if(initial.ino!==after.ino||initial.size!==after.size||initial.mtimeMs!==after.mtimeMs)throw Error('File changed during read');const current=await fs.stat(await this.resolve(relative));if(current.ino!==initial.ino||current.dev!==initial.dev)throw Error('File replaced during read');}finally{await handle.close();}
  if(bytes.length>this.maxBytes||bytes.includes(0))throw Error('Binary or oversized file');
  let text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),version=null,dirty=false;
  if(overlay){const buffers=typeof this.buffers==='function'?await this.buffers():this.buffers;if(Object.hasOwn(buffers,relative)){const b=buffers[relative];if(!b||typeof b.text!=='string'||Buffer.byteLength(b.text)>this.maxBytes)throw Error('Invalid editor buffer');text=b.text;version=b.version;dirty=b.dirty!==false;}}
  if(redact(text,this.secrets)!==text)throw Error('Potential secret excluded from context');
  return {path:relative,text,version,dirty,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 }
 async search(query,{maxFiles=256,maxHits=100,maxBytes=64*1024*1024}={}){
  if(typeof query!=='string'||!query||query.length>256)throw Error('Invalid search');
  const hits=[];let inspected=0,bytes=0,excluded=0;
  for(const p of await this.list()){
   if(inspected>=maxFiles||bytes>=maxBytes||hits.length>=maxHits)return {hits,truncated:true,excluded};
   inspected++;
   let file;try{file=await this.read(p);}catch{excluded++;continue;}
   bytes+=Buffer.byteLength(file.text);
   if(bytes>maxBytes)return {hits,truncated:true,excluded};
   let line=0;
   for(const text of file.text.split(/\r?\n/)){
    line++;
    if(text.includes(query)){
     if(hits.length>=maxHits)return {hits,truncated:true,excluded};
     hits.push({path:p,line,text:text.slice(0,500)});
    }
   }
  }
  return {hits,truncated:false,excluded};
 }
 async context(paths){if(!Array.isArray(paths)||paths.length>24)throw Error('Select at most 24 context files');const result=[];let total=0;for(const p of [...new Set(paths)]){const f=await this.read(p);total+=Buffer.byteLength(f.text);if(total>this.maxBytes)throw Error('Selected context exceeds limit');result.push(f);}return result;}
}
module.exports={Workspace,safeRelative,redact};

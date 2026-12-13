'use strict';
const fs=require('node:fs/promises'), path=require('node:path'), crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
class WorkbenchStore {
  constructor(directory, root) { this.directory=path.join(directory,'workbench'); this.root=path.resolve(root); this.file=path.join(this.directory,hash(this.root)+'.json'); }
  async read() {
    try {
      const value=JSON.parse(await fs.readFile(this.file,'utf8'));
      if(value.version!==1||value.root!==this.root||!Array.isArray(value.plans)||!Array.isArray(value.history)) throw Error('Invalid workbench state');
      if(value.projectRules===undefined)value.projectRules=[];
      if(!Array.isArray(value.projectRules)||value.projectRules.length>4||value.projectRules.some(p=>typeof p!=='string'))throw Error('Invalid project rules');
      return value;
    } catch(e) { if(e.code!=='ENOENT') throw e; return {version:1,root:this.root,plans:[],history:[],docs:null,glossary:{},projectRules:[]}; }
  }
  async update(change) {
    await fs.mkdir(this.directory,{recursive:true,mode:0o700});
    let lock;
    try { lock=await fs.open(this.file+'.lock','wx',0o600); } catch(e) { if(e.code==='EEXIST') throw Error('Рабочий процесс открыт другим окном или прерван. Повторите позже; данные сохранены.'); throw e; }
    let temp;
    try {
      const state=await this.read(); await change(state);
      if(state.plans.length>100)throw Error('Можно сохранить до 100 планов. Удалите ненужный план без зависимых задач.');state.history=state.history.slice(-100);
      const encoded=JSON.stringify(state);
      if(Buffer.byteLength(encoded)>4*1024*1024) throw Error('История превышает 4 МиБ. Удалите ненужные сеансы.');
      temp=this.file+'.'+crypto.randomUUID()+'.tmp';
      const handle=await fs.open(temp,'wx',0o600);
      try { await handle.writeFile(encoded); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(temp,this.file);temp=null;
      return state;
    } finally { if(temp) await fs.unlink(temp).catch(()=>{});await lock.close();await fs.unlink(this.file+'.lock'); }
  }
}
function newPlan({title,steps,files=[],checks=[],criteria=[],dependencies=[]}) {
  if(typeof title!=='string'||!title.trim()||title.length>500||!Array.isArray(steps)||!steps.length||steps.length>30) throw Error('План: название и от 1 до 30 шагов');
  for(const list of [steps,files,checks]) if(!Array.isArray(list)||list.some(x=>typeof x!=='string'||!x.trim()||x.length>1000)) throw Error('Некорректный пункт плана');
  if(files.length>12)throw Error('План может включать не более 12 файлов. Разделите задачу на этапы.');
  if(!Array.isArray(criteria)||criteria.length>20||criteria.some(c=>!c||!['manual','check'].includes(c.type)||typeof c.id!=='string'||typeof c.text!=='string'||!c.text.trim()||c.text.length>500)||new Set(criteria.map(c=>c.id)).size!==criteria.length)throw Error('Некорректные критерии готовности');
  if(!Array.isArray(dependencies)||dependencies.length>20||dependencies.some(id=>typeof id!=='string')||new Set(dependencies).size!==dependencies.length)throw Error('Некорректные зависимости');
  return {id:crypto.randomUUID(),title:title.trim(),steps:steps.map(text=>({text,status:'todo'})),files,checks,criteria:criteria.map(({id,type,text})=>({id,type,text})),dependencies,evidence:{},createdAt:new Date().toISOString()};
}
module.exports={WorkbenchStore,newPlan};

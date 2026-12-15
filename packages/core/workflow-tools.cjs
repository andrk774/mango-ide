'use strict';
const crypto=require('node:crypto'),path=require('node:path');
const {safeRelative}=require('./workspace.cjs');
const {flattenTranslations}=require('./project-tools.cjs');
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');

function criteria(text='',requireCheck=false){
 const lines=Array.isArray(text)?text:String(text).split('\n').filter(x=>x.trim());
 if(lines.length>19||lines.some(x=>typeof x!=='string'||!x.trim()||x.length>500))throw Error('До 19 критериев, каждый не длиннее 500 символов');
 return [...lines.map((text,i)=>({id:'manual-'+i,type:'manual',text:text.trim()})),...(requireCheck?[{id:'project-check',type:'check',text:'Настроенная проверка проекта прошла'}]:[])];
}
function acceptance(plan,snapshot){
 return (plan.criteria||[]).map(criterion=>{
  const proof=plan.evidence?.[criterion.id],current=!!snapshot&&proof?.snapshot===snapshot;
  return {...criterion,status:!proof?'pending':!current?'stale':criterion.type==='check'&&proof.passed===true?'verified':criterion.type==='manual'&&proof.confirmed===true?'confirmed':'failed',proof:proof||null};
 });
}
function validateSchedule(plans){
 const byId=new Map(plans.map(p=>[p.id,p]));if(byId.size!==plans.length)throw Error('Повторяющийся идентификатор плана');
 const active=new Set(),done=new Set();
 function visit(id){if(active.has(id))throw Error('Цикл зависимостей планов');if(done.has(id))return;const plan=byId.get(id);if(!plan)throw Error('Зависимый план не найден');active.add(id);
  const deps=plan.dependencies||[];if(!Array.isArray(deps)||deps.length>20||new Set(deps).size!==deps.length)throw Error('До 20 разных зависимостей');for(const dep of deps)visit(dep);active.delete(id);done.add(id);}
 for(const id of byId.keys())visit(id);return plans;
}
function queue(plans){
 validateSchedule(plans);const byId=new Map(plans.map(p=>[p.id,p]));
 return plans.map(plan=>({...plan,queueState:plan.completed?'completed':(plan.dependencies||[]).some(id=>!byId.get(id).completed)?'blocked':'ready',blockedBy:(plan.dependencies||[]).filter(id=>!byId.get(id).completed)}));
}
function completePlan(plan,snapshot){
 const result=acceptance(plan,snapshot);if(!result.length||result.some(c=>!['verified','confirmed'].includes(c.status)))throw Error('Подтвердите все критерии для текущих файлов');
 plan.completed={time:new Date().toISOString(),snapshot};return plan;
}
function resumePlan(plan,snapshot){
 const checkpoint=plan.checkpoint,valid=checkpoint?.snapshot===snapshot;
 const start=valid?checkpoint.step+1:0;
 return {start,checkpointCurrent:!!valid,steps:plan.steps.slice(start),warning:checkpoint&&!valid?'Файлы изменились после checkpoint; прошлые проверки не подтверждают текущее состояние.':''};
}
function graph(map,selected){
 const known=new Set(map.files.map(f=>f.path)),edges=map.files.flatMap(f=>f.imports.filter(i=>i.target&&known.has(i.target)).map(i=>({from:f.path,to:i.target,line:i.line})));
 const reverse=new Map();
 for (const {from,to} of edges) {
   if (!reverse.has(to)) reverse.set(to,[]);
   reverse.get(to).push(from);
 }
 const impacted=new Set(selected?[selected]:[]);
 for (const name of impacted) for (const source of reverse.get(name)||[]) impacted.add(source);
 return {nodes:map.files.map(f=>({path:f.path,routes:f.routes.length,symbols:f.symbols.length,dirty:f.dirty,impacted:impacted.has(f.path)})),edges,selected:selected||null,impacted:[...impacted],partial:map.partial};
}
function parseHunks(diff){
 const files=new Map();let file;
 for(const line of diff.split('\n')){
  if(line.startsWith('+++ b/')){file=line.slice(6);files.set(file,[]);}
  const match=line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);if(match&&file)files.get(file).push({line:Number(match[1]),count:match[2]===undefined?1:Number(match[2])});
 }return files;
}
function diagnose(map,log,diff='',diagnostics=[]){
 const changed=parseHunks(diff),references=[],seen=new Set();
 const add=(file,line,reason)=>{const key=file.path+':'+line+':'+reason;if(seen.has(key))return;seen.add(key);references.push({path:file.path,line,detail:reason,changed:(changed.get(file.path)||[]).some(h=>line>=h.line&&line<h.line+Math.max(h.count,1))});};
 for(const file of map.files){
  const escaped=file.path.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  for(const match of String(log).matchAll(new RegExp(escaped+'(?::(\\d+)(?::\\d+)?|["\\\'],?\\s*line (\\d+))','g')))add(file,Math.max(1,Number(match[1]||match[2])),'Указано в журнале');
  for(const entry of diagnostics.filter(d=>d.path===file.path))add(file,entry.line,'Диагностика редактора: '+entry.message);
 }
 const paths=new Set(references.map(r=>r.path)),g=graph(map);const tests=map.files.filter(f=>/(?:^|\/)(?:test[^/]*|[^/]+[._](?:test|spec))\.[^/]+$/.test(f.path)&&([...paths].some(p=>g.edges.some(e=>e.from===f.path&&e.to===p))||[...paths].some(p=>path.posix.basename(f.path).includes(path.posix.basename(p).split('.')[0])))).map(f=>f.path);
 return {references:references.slice(0,80),tests:tests.slice(0,24),changedFiles:[...changed.keys()],partial:map.partial,conclusion:references.length?'Найдены ссылки на исходники; совпадение с изменением — подсказка, а не доказанная причина.':'Прямых ссылок на доступные исходники не найдено.'};
}
function docsDrift(baseline,map){
 const current=Object.fromEntries(map.files.map(f=>[f.path,{hash:f.hash,routes:f.routes.map(r=>r.method+' '+r.route),symbols:f.symbols.map(s=>s.name)}]));
 if(!baseline)return {tracked:false,current,changed:[],removed:[],added:[],partial:map.partial};
 const changed=[];
 for(const [file,now] of Object.entries(current)){const old=baseline[file];if(!old||old.hash===now.hash)continue;changed.push({path:file,addedRoutes:now.routes.filter(r=>!old.routes.includes(r)),removedRoutes:old.routes.filter(r=>!now.routes.includes(r)),addedSymbols:now.symbols.filter(s=>!old.symbols.includes(s)),removedSymbols:old.symbols.filter(s=>!now.symbols.includes(s))});}
 return {tracked:true,current,changed,removed:map.partial?[]:Object.keys(baseline).filter(p=>!current[p]),added:Object.keys(current).filter(p=>!baseline[p]),partial:map.partial};
}
function translationSizing(base,target,{ratio=1.5,maxExtra=20}={}){
 const a=flattenTranslations(base),b=flattenTranslations(target),issues=[];
 for(const [key,text] of Object.entries(a)){if(!Object.hasOwn(b,key))continue;const count=s=>Array.from(s.replace(/\{[^}]*\}|%(?:\d+\$)?[sdif]/g,'')).length;const from=count(text),to=count(b[key]);if(to>Math.max(from*ratio,from+maxExtra))issues.push({key,kind:'expansion',sourceLength:from,targetLength:to,note:'Проверьте реальный элемент интерфейса'});}
 return issues;
}
function handoff({project,task,files,conversation=[],plan=null,requestId=crypto.randomUUID()}){
 if(!project||!/^[\w.-]+\/[\w.-]+$/.test(project.repo)||!project.branch||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(project.source_sha))throw Error('Для передачи нужны репозиторий, ветка и точный commit');
 if(!Array.isArray(files)||!files.length||files.length>28)throw Error('Выберите исходники для передачи');
 const context=files.map(f=>({path:safeRelative(f.path),sha256:digest(f.text)}));
 if(new Set(context.map(f=>f.path)).size!==context.length)throw Error('Повторяющийся файл контекста');
 const value={format:'mango-task/v1',request_id:requestId,project,task,context,conversation:conversation.slice(-6).map(m=>({role:m.role,text:String(m.text).slice(0,3000)})),plan:plan?{title:plan.title,steps:plan.steps,checkpoint:plan.checkpoint||null}:null};
 if(Buffer.byteLength(JSON.stringify(value))>64000)throw Error('Контекст передачи превышает 64 КиБ');return value;
}
module.exports={criteria,acceptance,validateSchedule,queue,completePlan,resumePlan,graph,parseHunks,diagnose,docsDrift,translationSizing,handoff};

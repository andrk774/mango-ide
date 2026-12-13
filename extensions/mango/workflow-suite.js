'use strict';
function tools(){try{return require('./core/workflow-tools.cjs');}catch{return require('../../packages/core/workflow-tools.cjs');}}
const actions=new Set(['graph','impact','modelProbe','criteriaEdit','criteriaConfirm','planCheck','planComplete','planCheckpoint','movePlan','deletePlan','runNext','docsDrift','docsPR','handoff','integrations','modelEvaluation']);
const now=()=>new Date().toISOString();
const snapshot=w=>w.assistant.core().checkSnapshot({root:w.assistant.root(),buffers:()=>w.assistant.workspaceBuffers(w.assistant.root())});
async function plan(w,id){const p=(await w.store().read()).plans.find(p=>p.id===id);if(!p)throw Error('План не найден');return p;}
async function checked(w,id){
 const result=await w.check();if(!result)return;
 await w.store().update(s=>{const p=s.plans.find(p=>p.id===id);if(!p)throw Error('План не найден');p.lastCheck={snapshot:result.snapshot,passed:result.passed===true,time:now(),log:String(result.log||'').slice(0,12000)};p.evidence??={};for(const c of p.criteria||[])if(c.type==='check')p.evidence[c.id]=p.lastCheck;});return result;
}
async function dispatch(w,m){
 const v=w.vscode,t=tools();
 if(m.action==='modelProbe')return require('./model-probe').open(v,w.assistant,w);
 if(m.action==='integrations')return require('./integrations').open(v,w.context,w.assistant,w.store());
 if(m.action==='modelEvaluation')return require('./evaluation').open(v,w,w.assistant);
 if(['graph','impact'].includes(m.action)){
  const map=await w.tools().projectMap(w.workspace());if(m.path&&!map.files.some(f=>f.path===m.path))throw Error('Файл карты не найден');const g=t.graph(map,m.path);
  w.report={title:'Карта зависимостей',text:`Статические связи. Файлов: ${g.nodes.length}. ${g.partial?'Обзор неполный. ':''}${m.path?'Изменение '+m.path+' может затронуть '+g.impacted.length+' файлов.':'Выберите файл, чтобы увидеть связанные компоненты.'}`,graph:g,files:g.impacted.map(path=>({path,line:1,detail:'Может зависеть от выбранного файла'}))};return;
 }
 if(m.action==='criteriaEdit'){
  const p=await plan(w,m.id),text=await v.window.showInputBox({title:'Критерии результата, через точку с запятой',value:(p.criteria||[]).filter(c=>c.type==='manual').map(c=>c.text).join('; '),ignoreFocusOut:true});if(text===undefined)return;
  const check=await v.window.showQuickPick(['Требовать успешную проверку проекта','Только подтверждение результата пользователем'],{title:'Проверки готовности'});if(!check)return;
  const conditions=t.criteria(text.split(';').map(x=>x.trim()).filter(Boolean),check.startsWith('Требовать'));
  await w.store().update(s=>{const p=s.plans.find(p=>p.id===m.id);if(!p)throw Error('План не найден');p.criteria=conditions;p.evidence={};p.completed=null;});return;
 }
 if(m.action==='criteriaConfirm'){
  const p=await plan(w,m.id),c=p.criteria?.find(c=>c.id===m.criterion&&c.type==='manual');if(!c)throw Error('Критерий не найден');const before=await snapshot(w);
  if(await v.window.showWarningMessage('Вы проверили результат: '+c.text+'?',{modal:true},'Подтвердить результат')!=='Подтвердить результат')return;
  if(before!==await snapshot(w))throw Error('Файлы изменились во время подтверждения');
  await w.store().update(s=>{const p=s.plans.find(p=>p.id===m.id);if(!p?.criteria?.some(item=>item.id===c.id&&item.text===c.text))throw Error('Критерии изменились');p.evidence??={};p.evidence[c.id]={confirmed:true,snapshot:before,time:now(),source:'user'};});return;
 }
 if(m.action==='planCheck')return checked(w,m.id);
 if(m.action==='planComplete'){
  const current=await snapshot(w);await w.store().update(s=>{const item=t.queue(s.plans).find(p=>p.id===m.id);if(!item)throw Error('План не найден');if(item.queueState==='blocked')throw Error('Сначала завершите зависимости плана');t.completePlan(s.plans.find(p=>p.id===m.id),current);});return;
 }
 if(m.action==='planCheckpoint'){
  const p=await plan(w,m.id),step=await v.window.showQuickPick(p.steps.map((s,index)=>({label:(index+1)+'. '+s.text,index})),{title:'Последний выполненный этап: затем запускается проверка'});if(!step)return;
  const result=await checked(w,m.id);if(!result?.passed)throw Error('Checkpoint не создан: проверка не пройдена');
  if(result.snapshot!==await snapshot(w))throw Error('Файлы изменились после проверки');
  await w.store().update(s=>{const p=s.plans.find(p=>p.id===m.id);if(p?.steps[step.index]?.text!==step.label.slice(step.label.indexOf('. ')+2))throw Error('План изменился');p.checkpoint={step:step.index,snapshot:result.snapshot,time:now()};});return;
 }
 if(m.action==='movePlan'){
  if(![-1,1].includes(m.direction))throw Error('Некорректное перемещение');await w.store().update(s=>{const i=s.plans.findIndex(p=>p.id===m.id),to=i+m.direction;if(i<0||to<0||to>=s.plans.length)return;[s.plans[i],s.plans[to]]=[s.plans[to],s.plans[i]];});return;
 }
 if(m.action==='runNext'){
  const next=t.queue((await w.store().read()).plans).find(p=>p.queueState==='ready');if(!next)throw Error('Нет доступных задач: проверьте зависимости и завершённые планы');return w.dispatch({action:'resumePlan',id:next.id});
 }
 if(m.action==='deletePlan'){
  const current=await plan(w,m.id);if((await w.store().read()).plans.some(p=>p.dependencies?.includes(m.id)))throw Error('От этого плана зависит другая задача');
  if(await v.window.showWarningMessage('Удалить план «'+current.title+'»?',{modal:true},'Удалить план')!=='Удалить план')return;
  await w.store().update(s=>{if(s.plans.some(p=>p.dependencies?.includes(m.id)))throw Error('От этого плана зависит другая задача');s.plans=s.plans.filter(p=>p.id!==m.id);});return;
 }
 if(m.action==='docsDrift'){
  const map=await w.tools().projectMap(w.workspace()),state=await w.store().read(),drift=t.docsDrift(state.docsContract,map);
  w.report={title:'Актуальность документации',text:drift.tracked?JSON.stringify({...drift,current:undefined},null,2):'Сначала зафиксируйте исходники для Docs. Дрейф показывает изменения кода, требующие проверки документации.',files:drift.changed.map(f=>({path:f.path,line:1,detail:[...f.addedRoutes.map(r=>'Добавлено: '+r),...f.removedRoutes.map(r=>'Удалено: '+r)].join('; ')||'Изменён исходник'}))};return;
 }
 if(m.action==='handoff'||m.action==='docsPR')return require('./handoff').open(v,w,w.assistant,{docs:m.action==='docsPR'});
 throw Error('Неизвестное действие рабочего процесса');
}
module.exports={tools,actions,dispatch,snapshot};

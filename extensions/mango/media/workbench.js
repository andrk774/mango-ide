(()=>{'use strict';
const api=acquireVsCodeApi(),$=id=>document.getElementById(id);
const send=(action,data={})=>{$('status').textContent='Выполняется…';api.postMessage({action,...data});};
document.querySelectorAll('[data-dev]').forEach(b=>b.addEventListener('click',()=>send('developer',{id:b.dataset.dev})));
document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>send(b.dataset.action)));
$('ai-plan').addEventListener('click',()=>send('aiPlan',{title:$('title').value}));
$('search').addEventListener('submit',e=>{e.preventDefault();send('search',{query:$('query').value});});
$('plan').addEventListener('submit',e=>{e.preventDefault();send('createPlan',{...Object.fromEntries(['title','steps','files','checks','criteria'].map(k=>[k,$(k).value])),requireCheck:$('require-check').checked,dependencies:[...$('depends').selectedOptions].map(x=>x.value)});});
function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
function button(text,action,data){const b=node('button',text);b.type='button';b.addEventListener('click',()=>send(action,data));return b;}
function pager(container,items,total,offset,onPage){
 const row=node('div','');row.className='pager';
 if(!total){row.textContent='Совпадений нет';container.append(row);return;}
 row.append(node('span',(offset+1)+'–'+Math.min(total,offset+items)+' из '+total));
 if(total>items){
  for(const [label,step] of [['Назад',-items],['Далее',items]]){
   const b=node('button',label);b.type='button';b.disabled=offset+step<0||offset+step>=total;
   b.addEventListener('click',()=>onPage(offset+step));row.append(b);
  }
 }
 container.append(row);
}
function renderFiles(files){
 const host=node('div','');
 function draw(start){
  host.replaceChildren();
  if(files.length>50)pager(host,50,files.length,start,draw);
  for(const file of files.slice(start,start+50)){
   const row=node('div','');row.className='file';
   row.append(button(file.path+':'+file.line,'openFile',{path:file.path,line:file.line}),node('span',file.detail||''));host.append(row);
  }
 }
 draw(0);return host;
}
function renderGraph(graph){
 const box=node('div',''),filter=document.createElement('input'),surface=node('div','');box.className='graph';filter.placeholder='Найти компонент';filter.setAttribute('aria-label','Фильтр карты');box.append(filter,surface);
 function draw(offset=0){
  const query=filter.value.toLowerCase(),all=graph.nodes.filter(n=>n.path.toLowerCase().includes(query)),nodes=all.slice(offset,offset+48);surface.replaceChildren();
  surface.append(node('p',`Показано ${nodes.length} из ${all.length} компонентов. Связи — статические импорты.`));
  pager(surface,48,all.length,offset,draw);
  const grid=node('div','');grid.className='graph-grid';
  for(const item of nodes){const cell=node('article','');cell.className='graph-node'+(item.impacted?' impacted':'');const pick=button(item.path,'impact',{path:item.path});pick.setAttribute('aria-pressed',String(graph.selected===item.path));cell.append(pick,node('p',`${item.symbols} объявлений · ${item.routes} API${item.dirty?' · несохранённые изменения':''}`));
   const outgoing=graph.edges.filter(e=>e.from===item.path),incoming=graph.edges.filter(e=>e.to===item.path);cell.append(node('p','Использует: '+(outgoing.map(e=>e.to).join(', ')||'нет найденных связей')),node('p','Используется: '+(incoming.map(e=>e.from).join(', ')||'нет найденных связей')),button('Открыть файл','openFile',{path:item.path,line:1}));grid.append(cell);
  }surface.append(grid);
 }filter.addEventListener('input',()=>draw());draw();return box;
}
window.addEventListener('message',({data:d})=>{
 if(d.type==='error'){$('status').textContent=d.message;return;}if(d.type!=='state')return;
 $('status').textContent=d.running?'ИИ выполняет задачу. Локальные результаты доступны ниже.':'Готово';$('project').textContent=d.root||'Откройте доверенную папку проекта';
 if(d.report){$('report').replaceChildren(node('h2',d.report.title),node('pre',d.report.text||''));if(d.report.graph)$('report').append(renderGraph(d.report.graph));if(d.report.files?.length)$('report').append(renderFiles(d.report.files));}
 const selected=new Set([...$('depends').selectedOptions].map(x=>x.value));$('depends').replaceChildren();for(const p of d.plans||[]){const o=node('option',p.title);o.value=p.id;o.selected=selected.has(p.id);$('depends').append(o);}
 $('plans').replaceChildren();for(const plan of d.plans||[]){
  const article=node('article','');article.append(node('h3',plan.title),node('p',({ready:'Готов к запуску',blocked:'Ожидает зависимости',completed:'Результат принят'})[plan.queueState]||'Запланировано'));
  if(plan.blockedBy?.length)article.append(node('p','Ожидаются: '+plan.blockedBy.map(id=>d.plans.find(p=>p.id===id)?.title||id).join(', ')));
  plan.steps.forEach((step,index)=>{const label=node('label',step.text),select=document.createElement('select');for(const [value,text] of [['todo','Запланировано'],['doing','В работе'],['done','Отмечено выполненным']]){const o=node('option',text);o.value=value;select.append(o);}select.value=step.status;select.addEventListener('change',()=>send('step',{id:plan.id,index,status:select.value}));label.append(select);article.append(label);});
  if(plan.checkpoint)article.append(node('p','Checkpoint: этап '+(plan.checkpoint.step+1)+' · '+plan.checkpoint.time));
  for(const criterion of plan.acceptance||[]){const row=node('div','');row.className='criterion';row.append(node('span',criterion.text),node('strong',({pending:'Не подтверждено',verified:'Проверка пройдена',confirmed:'Подтверждено пользователем',stale:'Файлы изменились',failed:'Проверка не пройдена'})[criterion.status]));if(criterion.type==='manual')row.append(button('Подтвердить результат','criteriaConfirm',{id:plan.id,criterion:criterion.id}));article.append(row);}
  const controls=node('div','');controls.className='row';const run=button('Продолжить с ИИ','resumePlan',{id:plan.id});run.disabled=d.running||['blocked','completed'].includes(plan.queueState);const complete=button('Принять результат','planComplete',{id:plan.id});complete.disabled=['blocked','completed'].includes(plan.queueState);controls.append(run,button('Критерии','criteriaEdit',{id:plan.id}),button('Проверить','planCheck',{id:plan.id}),button('Зафиксировать этап','planCheckpoint',{id:plan.id}),complete,button('Выше','movePlan',{id:plan.id,direction:-1}),button('Ниже','movePlan',{id:plan.id,direction:1}),button('Удалить план','deletePlan',{id:plan.id}));article.append(controls);$('plans').append(article);
 }
 $('history').replaceChildren();if(!d.history?.length)$('history').append(node('p','Сохранённых сеансов пока нет.'));for(const item of [...(d.history||[])].reverse()){const row=node('article','');row.append(node('h3',item.title),node('p',item.time+' · '+item.status),button('Открыть переписку','resumeHistory',{id:item.id}));$('history').append(row);}
});send('refresh');
})();

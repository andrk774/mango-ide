(()=>{'use strict';
const api=acquireVsCodeApi(),$=id=>document.getElementById(id);
const send=(action,data={})=>{ $('status').textContent='Выполняется…';api.postMessage({action,...data}); };
document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>send(b.dataset.action)));
$('ai-plan').addEventListener('click',()=>send('aiPlan',{title:$('title').value}));
$('search').addEventListener('submit',e=>{e.preventDefault();send('search',{query:$('query').value});});
$('plan').addEventListener('submit',e=>{e.preventDefault();send('createPlan',Object.fromEntries(['title','steps','files','checks'].map(k=>[k,$(k).value])));});
function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
function button(text,action,data){const b=node('button',text);b.addEventListener('click',()=>send(action,data));return b;}
window.addEventListener('message',({data:d})=>{
 if(d.type==='error'){$('status').textContent=d.message;return;}
 if(d.type!=='state')return;
 $('status').textContent=d.running?'ИИ выполняет задачу. Локальные результаты доступны ниже.':'Готово';$('project').textContent=d.root||'Откройте доверенную папку проекта';
 if(d.report){$('report').replaceChildren(node('h2',d.report.title),node('pre',d.report.text||''));for(const file of d.report.files||[]){const row=node('div','');row.className='file';row.append(button(file.path+':'+file.line,'openFile',{path:file.path,line:file.line}),node('span',file.detail||''));$('report').append(row);}}
 $('plans').replaceChildren();for(const plan of d.plans||[]){const article=node('article','');article.append(node('h3',plan.title));plan.steps.forEach((step,index)=>{const label=node('label',step.text),select=document.createElement('select');for(const [value,text] of [['todo','Запланировано'],['doing','В работе'],['done','Отмечено выполненным']]){const o=node('option',text);o.value=value;select.append(o);}select.value=step.status;select.addEventListener('change',()=>send('step',{id:plan.id,index,status:select.value}));label.append(select);article.append(label);});const b=button('Продолжить с ИИ','resumePlan',{id:plan.id});b.disabled=d.running;article.append(b);$('plans').append(article);}
 $('history').replaceChildren();if(!d.history?.length)$('history').append(node('p','Сохранённых сеансов пока нет.'));for(const item of [...(d.history||[])].reverse()){const row=node('article','');row.append(node('h3',item.title),node('p',item.time+' · '+item.status),button('Открыть переписку','resumeHistory',{id:item.id}));$('history').append(row);}
});
send('refresh');
})();

(()=>{'use strict';
const api=window.mangoBoot.api;let taskId='ui';
const $=id=>document.getElementById(id);
// Webview DOM is destroyed when hidden. Keep only the unsent editor state;
// never put provider keys or the conversation into webview persisted state.
const restored=api.getState();
if(restored?.version===1&&typeof restored.draft==='string'){
 $('prompt').value=restored.draft.slice(0,8000);
 if(Number.isInteger(restored.start)&&Number.isInteger(restored.end))$('prompt').setSelectionRange(restored.start,restored.end);
}
const saveDraft=()=>api.setState({version:1,draft:$('prompt').value.slice(0,8000),start:$('prompt').selectionStart,end:$('prompt').selectionEnd});
$('prompt').addEventListener('input',saveDraft);
$('prompt').addEventListener('select',saveDraft);
const send=(type,extra={})=>api.postMessage({version:1,taskId,requestId:crypto.randomUUID(),type,...extra});
for(const type of ['configure','stop','undo','clear','workbench'])$(type).addEventListener('click',()=>send(type));
$('mode').addEventListener('change',()=>send('mode',{mode:$('mode').value}));
$('form').addEventListener('submit',event=>{event.preventDefault();const prompt=$('prompt').value.trim();if(prompt){send('send',{prompt});$('prompt').value='';saveDraft();}});
const money=n=>Number.isFinite(n)?n.toFixed(4):'—';
function outcome(value){
 const target=$('outcome');target.replaceChildren();if(!value)return;
 const titles={verified:'Проверки пройдены',incomplete:'Осталась незавершённая работа',proposed:'Изменения готовы к просмотру',completed:'Ответ получен',stopped:'Задача остановлена',error:'Задача завершилась с ошибкой'};
 const card=document.createElement('article');card.className='outcome '+(value.historical?'historical':value.status||'incomplete');
 const title=document.createElement('h2');title.textContent=(value.historical?'Сохранённый результат: ':'')+(titles[value.status]||'Результат задачи');card.append(title);
 if(value.historical){const note=document.createElement('p');note.textContent='Это результат прошлого сеанса. Проверки для текущих файлов не запускались; предложения изменений не восстановлены.';card.append(note);}
 const summary=value.summary||{},counts=document.createElement('p');
 counts.textContent='Предложений: '+(summary.proposed?.length||0)+' · Применено: '+(summary.applied?.length||0)+' · Запросов: '+(summary.modelCalls??value.steps??0)+'/4';card.append(counts);
 for(const check of summary.checks||[]){
  const row=document.createElement('p'),result=check.result;
  row.textContent=(check.phase==='baseline'?'Исходные тесты':'Проверка изменений')+': '+(result?.passed?'пройдена':result?'не пройдена':'не выполнена')+(Number.isInteger(result?.exitCode)?' · код '+result.exitCode:'');card.append(row);
  if(result?.log||check.error){const details=document.createElement('details'),caption=document.createElement('summary'),log=document.createElement('pre');caption.textContent='Результат проверки';log.textContent=String(result?.log||check.error).slice(0,32000);details.append(caption,log);card.append(details);}
 }
 if(value.status==='incomplete'){
  const reason=document.createElement('p');reason.textContent=['call_limit','model_call_limit','max_model_calls'].includes(value.reason)?'Достигнут лимит четырёх запросов. Применённые изменения сохранены; проверьте результаты и diff.':'Задача завершена частично. Проверьте изменения и результаты тестов.';card.append(reason);
 }
 if(value.status==='proposed'&&!value.historical){const note=document.createElement('p');note.textContent='Файлы не изменены автоматически. Просмотрите diff и подтвердите применение.';card.append(note);}
 target.append(card);
}
window.addEventListener('message',event=>{
 const m=event.data;if(m?.version!==1||m.type!=='state')return;const d=m.data;taskId=d.taskId||'ui';
 $('state').textContent=d.state;$('mode').value=d.mode;$('send').disabled=d.running;$('configure').disabled=d.running;$('mode').disabled=d.running;$('stop').disabled=!d.running;$('undo').disabled=d.running;
 $('budget').textContent=d.budget?'Расход: $'+money(d.budget.spent)+' из $'+money(d.budget.limit)+(d.budget.unknown?' · требуется сверка стоимости':''):'';
 $('progress').textContent=d.progress&&d.running?'Осталось запросов: '+d.progress.remainingCalls+' из '+d.progress.maxCalls:'';
 $('context').replaceChildren();for(const c of d.context||[]){const tag=document.createElement('span');tag.className='context';tag.textContent=c.path+(c.dirty?' · несохранённый':'');$('context').append(tag);}
 $('messages').replaceChildren();for(const item of d.messages){const article=document.createElement('article');article.className=item.role;const who=document.createElement('small');who.textContent=item.role==='user'?'Вы':'Mango';const body=document.createElement('p');body.textContent=item.text;article.append(who,body);$('messages').append(article);}
 outcome(d.outcome);
 $('proposals').replaceChildren();for(const p of d.proposals){const card=document.createElement('article');card.className='proposal';const title=document.createElement('h2');title.textContent=p.summary;card.append(title);for(const f of p.files){const line=document.createElement('p');line.textContent=f.operation+' · '+f.path+(f.to?' → '+f.to:'');card.append(line);}const diff=document.createElement('button');diff.textContent='Посмотреть diff';diff.addEventListener('click',()=>send('diff',{id:p.id}));const apply=document.createElement('button');apply.textContent=p.applied?'Применено':'Применить';apply.disabled=p.applied||d.running;apply.addEventListener('click',()=>send('apply',{id:p.id}));const select=document.createElement('button');select.textContent='Выбрать фрагменты';select.disabled=p.applied||d.running;select.addEventListener('click',()=>send('selectChanges',{id:p.id}));card.append(diff,select,apply);$('proposals').append(card);}
});
send('ready');
window.mangoBoot.ready();
})();

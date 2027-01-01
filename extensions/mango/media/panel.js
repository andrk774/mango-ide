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
const actions={
 write:'Например, добавь поиск по названию…',
 explain:'Что разобрать подробнее? Можно оставить пустым.',
 fix:'Опишите ошибку или оставьте поле пустым…',
 refactor:'Что важно сохранить? Например, формат ответа…',
 tests:'Укажите сценарии или оставьте выбор Artex…'
};
let binding=null,kind=Object.hasOwn(actions,restored?.kind)?restored.kind:'write',pending=null;
const saveDraft=()=>api.setState({version:1,kind,draft:$('prompt').value.slice(0,8000),start:$('prompt').selectionStart,end:$('prompt').selectionEnd});
$('prompt').addEventListener('input',saveDraft);
$('prompt').addEventListener('select',saveDraft);
const send=(type,extra={})=>api.postMessage({version:1,taskId,requestId:crypto.randomUUID(),type,...extra});
for(const type of ['configure','stop','undo','clear','team11','workbench'])$(type).addEventListener('click',()=>send(type));
$('mode').addEventListener('change',()=>send('mode',{mode:$('mode').value}));
$('use-mango').addEventListener('click',()=>{if(binding)send('mango');});
$('use-artex').addEventListener('click',()=>{if(!binding)send('artex');});
$('artex-refresh').addEventListener('click',()=>send('artex'));
function chooseKind(value){
 kind=value;
 for(const action of Object.keys(actions))$('artex-'+action).setAttribute('aria-pressed',String(action===kind));
 $('artex-hint').textContent=kind==='explain'?'Только чтение. Artex объяснит код на примере.':'Сначала покажем разницу в коде. Изменения применяете вы.';
 $('prompt-label').textContent=kind==='write'?'Задача для Artex':'Уточнение для Artex (необязательно)';
 $('prompt').placeholder=actions[kind];
 $('prompt').required=kind==='write';
}
for(const action of Object.keys(actions))$('artex-'+action).addEventListener('click',()=>{chooseKind(action);saveDraft();$('prompt').focus();});
function renderArtex(d){
 const changed=binding?.id!==d.artex?.id;
 binding=d.artex;
 $('artex').hidden=!binding;
 $('undo').hidden=!d.canUndo;
 $('clear').hidden=!d.hasHistory;
 $('clear').disabled=d.running;
 for(const id of ['mango-intro','mango-mode','workbench'])$(id).hidden=!!binding;
 $('use-mango').setAttribute('aria-pressed',String(!binding));
 $('use-artex').setAttribute('aria-pressed',String(!!binding));
 for(const id of ['use-mango','use-artex','artex-refresh'])$(id).disabled=d.running;
 $('send').textContent=binding?'Спросить Artex ↗':'Отправить ↗';
 if(pending&&pending.id===d.accepted){
   if($('prompt').value===pending.value){$('prompt').value='';saveDraft();}
   pending=null;
 }
 if(!binding){
   $('prompt-label').textContent='Задача по открытому файлу';
   $('prompt').placeholder='Объясни этот код или предложи исправление…';
   $('prompt').required=true;
   return;
 }
 $('artex-name').textContent=binding.label;
 $('artex-scope').textContent=binding.scope+(binding.dirty?' · не сохранён':'');
 for(const action of Object.keys(actions))$('artex-'+action).disabled=d.running||(!binding.hasFile&&action!=='write');
 chooseKind(binding.hasFile?kind:'write');
 $('send').disabled=d.running;
 $('artex-skills').disabled=d.running;
 if(changed&&!d.running)$('prompt').focus({preventScroll:true});
}
$('form').addEventListener('submit',event=>{
 event.preventDefault();
 const prompt=$('prompt').value.trim();
 if(binding){
   if($('send').disabled||(kind==='write'&&!prompt))return;
   pending={id:crypto.randomUUID(),value:$('prompt').value};
   $('send').disabled=true;
   send('artexRun',{requestId:pending.id,binding:binding.id,kind,prompt,skill:$('artex-skills').value});
 }else if(prompt){send('send',{prompt});$('prompt').value='';saveDraft();}
});
const money=n=>Number.isFinite(n)?(n>0&&n<.0001?n.toPrecision(3):n.toFixed(4)):'—';
const tokens=n=>n+' '+(n%10===1&&n%100!==11?'токен':n%10>=2&&n%10<=4&&!(n%100>=12&&n%100<=14)?'токена':'токенов');
function outcome(value){
 const target=$('outcome');target.replaceChildren();if(!value)return;
 const titles={verified:'Проверки пройдены',incomplete:'Осталась незавершённая работа',proposed:'Изменения готовы к просмотру',completed:'Ответ получен',stopped:'Задача остановлена',error:'Задача завершилась с ошибкой'};
 const card=document.createElement('article');card.className='outcome '+(value.historical?'historical':value.status||'incomplete');
 const title=document.createElement('h2');title.textContent=(value.historical?'Сохранённый результат: ':'')+(titles[value.status]||'Результат задачи');card.append(title);
 if(value.historical){const note=document.createElement('p');note.textContent='Это результат прошлого сеанса. Проверки для текущих файлов не запускались; предложения изменений не восстановлены.';card.append(note);}
 const summary=value.summary||{},counts=document.createElement('p');
 counts.textContent='Предложений: '+(summary.proposed?.length||0)+' · Применено: '+(summary.applied?.length||0)+' · Запросов: '+(summary.modelCalls??value.steps??0)+'/4';card.append(counts);
 // Older saved outcomes only had the final response's usage.
 if(value.steps>0&&value.usage&&Object.hasOwn(value,'taskCostUsd')){
  const row=document.createElement('p'),u=value.usage;
  const count=Number.isSafeInteger(u.total_tokens)?tokens(u.total_tokens):
    u.knownTokens>0?'не менее '+tokens(u.knownTokens):'нет данных о токенах';
  const price=Number.isFinite(value.taskCostUsd)?'$'+money(value.taskCostUsd):
    (value.knownCostUsd>0?'учтено $'+money(value.knownCostUsd)+' · ':'')+'стоимость требует сверки';
  const last=value.lastStepUsage?.total_tokens;
  row.textContent='За задачу · '+count+' · '+price+
    (u.cache_read_input_tokens?' · из кэша '+tokens(u.cache_read_input_tokens):'')+
    (u.cache_creation_input_tokens?' · запись в кэш '+tokens(u.cache_creation_input_tokens):'')+
    (u.cache_cost_basis==='input-ceiling'?' · кэш по верхней цене входа':'')+
    (value.steps>1&&Number.isSafeInteger(last)?' · Последний запрос · '+tokens(last):'');
  card.append(row);
 }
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
 if(d.artex!==undefined)renderArtex(d);
 $('budget').textContent=d.budget?'Расход проекта · $'+money(d.budget.spent)+' из $'+money(d.budget.limit)+(d.budget.unknown?' · требуется сверка стоимости':''):'';
 $('progress').textContent=d.progress&&d.running?'Осталось запросов: '+d.progress.remainingCalls+' из '+d.progress.maxCalls:'';
 $('context').replaceChildren();for(const c of d.context||[]){const tag=document.createElement('span');tag.className='context';tag.textContent=c.path+(c.dirty?' · несохранённый':'');$('context').append(tag);}
 $('messages').replaceChildren();for(const item of d.messages){const article=document.createElement('article');article.className=item.role;const who=document.createElement('small');who.textContent=item.role==='user'?'Вы':item.assistant==='artex'?'Artex':'Mango';const body=document.createElement('p');body.textContent=item.text;article.append(who,body);$('messages').append(article);}
 outcome(d.outcome);
 $('proposals').replaceChildren();for(const p of d.proposals){const card=document.createElement('article');card.className='proposal';const title=document.createElement('h2');title.textContent=p.summary;card.append(title);for(const f of p.files){const line=document.createElement('p');line.textContent=f.operation+' · '+f.path+(f.to?' → '+f.to:'');card.append(line);}const diff=document.createElement('button');diff.textContent='Посмотреть diff';diff.addEventListener('click',()=>send('diff',{id:p.id}));const apply=document.createElement('button');apply.textContent=p.applied?'Применено':'Применить';apply.disabled=p.applied||d.running;apply.addEventListener('click',()=>send('apply',{id:p.id}));const select=document.createElement('button');select.textContent='Выбрать фрагменты';select.disabled=p.applied||d.running;select.addEventListener('click',()=>send('selectChanges',{id:p.id}));card.append(diff,select,apply);$('proposals').append(card);}
});
send('ready');
window.mangoBoot.ready();
})();

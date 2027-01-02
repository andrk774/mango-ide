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
for(const type of ['configure','keyoneday','profiles','stop','undo','clear','team11','workbench'])$(type).addEventListener('click',()=>{
 $('tools').open=false;
 send(type);
});
let activePack=false,canChat=false,initialised=false;
$('other').addEventListener('click',()=>send('configure'));
$('model').addEventListener('click',()=>send(activePack?'keyoneday':'profiles'));
window.addEventListener('click',e=>{if(!$('tools').contains(e.target))$('tools').open=false;});
window.addEventListener('keydown',e=>{if(e.key==='Escape')$('tools').open=false;});
const ideas={explain:'Объясни, как работает открытый файл.',fix:'Найди ошибку в открытом файле и предложи исправление.',test:'Напиши тесты для открытого файла. Проверь также граничные случаи.'};
for(const [id,value] of Object.entries(ideas))$('idea-'+id).addEventListener('click',()=>{
 const el=$('prompt');el.value=[el.value.trim(),value].filter(Boolean).join(' ').slice(0,8000);
 el.focus();saveDraft();
});
$('prompt').addEventListener('keydown',e=>{
 if(e.key!=='Enter'||e.shiftKey||e.altKey||e.isComposing||e.repeat)return;
 e.preventDefault();
 if(!$('send').disabled)$('form').requestSubmit();
});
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
 $('send').textContent=binding?'Спросить Artex':'Отправить';
 if(pending&&pending.id===d.accepted){
   if($('prompt').value===pending.value){$('prompt').value='';saveDraft();}
   pending=null;
 }
 if(!binding){
   $('prompt-label').textContent='Задача по открытому файлу';
   $('prompt').placeholder='Опишите задачу…';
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
 if($('send').disabled)return;
 const prompt=$('prompt').value.trim();
 if(binding){
   if($('send').disabled||(kind==='write'&&!prompt))return;
   pending={id:crypto.randomUUID(),value:$('prompt').value};
   $('send').disabled=true;
   send('artexRun',{requestId:pending.id,binding:binding.id,kind,prompt,skill:$('artex-skills').value});
 }else if(prompt){
   if(!initialised){send('send',{prompt});$('prompt').value='';saveDraft();return;}
   if(!canChat)return;
   pending={id:crypto.randomUUID(),value:$('prompt').value};
   $('send').disabled=true;
   send('send',{requestId:pending.id,prompt});
 }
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
 const pack=value.billingMode==='keyoneday-pack';
 if(value.steps>0&&value.usage&&(pack||Object.hasOwn(value,'taskCostUsd'))){
  const row=document.createElement('p'),u=value.usage;
  const count=Number.isSafeInteger(u.total_tokens)?tokens(u.total_tokens):
    u.knownTokens>0?'не менее '+tokens(u.knownTokens):'нет данных о токенах';
  const price=Number.isFinite(value.taskCostUsd)?'$'+money(value.taskCostUsd):
    (value.knownCostUsd>0?'учтено $'+money(value.knownCostUsd)+' · ':'')+'стоимость требует сверки';
  const last=value.lastStepUsage?.total_tokens;
  row.textContent='За задачу · '+count+(pack?' · пакет KeyOneDay':' · '+price)+
    (u.cache_read_input_tokens?' · из кэша '+tokens(u.cache_read_input_tokens):'')+
    (u.cache_creation_input_tokens?' · запись в кэш '+tokens(u.cache_creation_input_tokens):'')+
    (!pack&&u.cache_cost_basis==='input-ceiling'?' · кэш по верхней цене входа':'')+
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
 const thread=$('thread'),follow=thread.scrollTop+thread.clientHeight>=thread.scrollHeight-48;
 const justConnected=initialised&&!canChat&&d.configured;
 initialised=true;canChat=!!d.configured;activePack=!!d.keyOneDayPack;
 $('keyoneday').disabled=!!d.running;
 $('profiles').disabled=$('other').disabled=$('model').disabled=!!d.running;
 $('empty').hidden=!!d.messages.length;
 $('welcome').textContent=canChat?'Что сделаем?':'Подключите модель';
 $('hint').textContent=canChat?'Выберите пример или напишите свою задачу.':'Вставьте API-ключ и выберите модель, чтобы начать работу с кодом.';
 $('ideas').hidden=!canChat||!!d.messages.length;
 $('connect').hidden=canChat;
 $('session').hidden=!canChat&&!d.canUndo;
 $('model').hidden=!canChat||!!d.artex;
 const title={'claude-opus-5':'Opus 5','claude-sonnet-5':'Sonnet 5','claude-sonnet-5.6':'Sonnet 5.6'};
 $('model').textContent=activePack?'KeyOneDay · '+(Object.hasOwn(title,d.modelName)?title[d.modelName]:d.modelName):d.modelName||'Выбор модели';
 $('model').title=activePack?'Сменить модель без ввода ключа':'Открыть Центр ИИ';
 $('keyoneday').className=d.configured?'':'primary';
 $('keyoneday-help').hidden=!!d.configured;
 if(d.artex!==undefined)renderArtex(d);
 if(!d.artex){
   $('send').disabled=!!d.running||!canChat;
   $('prompt').placeholder=canChat?'Опишите задачу…':'Можно написать задачу заранее…';
   if(justConnected)$('prompt').focus({preventScroll:true});
 }
 if(pending&&!d.running&&d.accepted!==pending.id)pending=null;
 $('state').hidden=!d.running&&(!d.state||['Провайдер не настроен','Готово · ключ из защищённого хранилища','Ответ получен','Ожидается решение','Проверки пройдены'].includes(d.state)||d.state.endsWith(' · Готово'));
 $('stop').hidden=!d.running;
 $('budget').textContent=d.budget?'Расход проекта · $'+money(d.budget.spent)+' из $'+money(d.budget.limit)+(d.budget.unknown?' · требуется сверка стоимости':''):'';
 $('progress').textContent=d.progress&&d.running?'Осталось запросов: '+d.progress.remainingCalls+' из '+d.progress.maxCalls:'';
 $('context').replaceChildren();for(const c of d.context||[]){const tag=document.createElement('span');tag.className='context';tag.textContent=c.path+(c.dirty?' · несохранённый':'');$('context').append(tag);}
 $('messages').replaceChildren();
 for(const item of d.messages){
  const article=document.createElement('article');article.className=item.role;
  const who=document.createElement('small');who.textContent=item.role==='user'?'Вы':item.assistant==='artex'?'Artex':'Mango';
  article.append(who);
  const blocks=item.role==='assistant'?item.text.split(/```/):[item.text];
  blocks.forEach((block,i)=>{
    if(!block.trim())return;
    const el=document.createElement(i%2?'pre':'p');
    el.textContent=i%2?block.replace(/^[a-z0-9+#.\-]*\n/i,'').trimEnd():block.trim();
    article.append(el);
    if(i%2){
      const copy=document.createElement('button');copy.textContent='Копировать код';
      copy.addEventListener('click',async()=>{
        try{await navigator.clipboard.writeText(el.textContent);copy.textContent='Скопировано';}
        catch{const range=document.createRange();range.selectNodeContents(el);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);copy.textContent='Нажмите Ctrl+C';}
      });
      article.append(copy);
    }
  });
  $('messages').append(article);
 }
 outcome(d.outcome);
 $('proposals').replaceChildren();for(const p of d.proposals){const card=document.createElement('article');card.className='proposal';const title=document.createElement('h2');title.textContent=p.summary;card.append(title);for(const f of p.files){const line=document.createElement('p');line.textContent=f.operation+' · '+f.path+(f.to?' → '+f.to:'');card.append(line);}const diff=document.createElement('button');diff.textContent='Посмотреть diff';diff.addEventListener('click',()=>send('diff',{id:p.id}));const apply=document.createElement('button');apply.textContent=p.applied?'Применено':'Применить';apply.disabled=p.applied||d.running;apply.addEventListener('click',()=>send('apply',{id:p.id}));const select=document.createElement('button');select.textContent='Выбрать фрагменты';select.disabled=p.applied||d.running;select.addEventListener('click',()=>send('selectChanges',{id:p.id}));card.append(diff,select,apply);$('proposals').append(card);}
 if(follow||d.running&&d.messages.at(-1)?.role==='user')thread.scrollTop=thread.scrollHeight;
});
send('ready');
window.mangoBoot.ready();
})();

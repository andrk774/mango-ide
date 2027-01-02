'use strict';
const {isPack,connect,change}=require('./keyoneday');
const {escape}=require('./tool-view');
const {label}=require('./ai-profiles');
const {ledger,totals,ask,report}=require('./ai-requests');
const roles={plan:'Планирование',fix:'Исправления',explain:'Объяснения и документация'};
const button=(action,name,id,primary=false)=>'<button '+(primary?'class="primary" ':'')+'data-do="'+action+'"'+(id==null?'':' data-id="'+id+'"')+'>'+escape(name)+'</button>';
function render(list,active,d,budget,diagnostics=[]){
  const current=list.find(p=>p.id===active),ref=id=>list.find(p=>p.id===id);
  const name=id=>ref(id)?label(ref(id)):'По умолчанию';
  const cards=list.map((p,i)=>'<article><small>'+escape(p.id===active?'Выбран · '+p.id.slice(0,6):p.id.slice(0,6))+'</small><h2>'+escape(label(p))+'</h2><p>'+escape(p.endpoint)+'</p><p>'+
    (p.localModel?'Локальная обработка':p.persist?'Системное хранилище':'Ключ на сеанс')+(isPack(p)?' · Пакет токенов':' · до $'+p.taskBudget+' за задачу')+'</p><div class="controls">'+
    '<p>В этом помощнике: текстовые запросы. Изображения, аудио и предел контекста не подтверждены.</p><p>'+escape(diagnostics.find(row=>row.endpoint===p.endpoint&&row.model===p.model)?.summary||'Измерение ещё не выполнялось')+'</p>'+button('select',p.id===active?'Подключить':'Выбрать',i,true)+button('question','Спросить без файлов',i)+button('test','Проверить ответ',i)+button('change','Другая модель',i)+(p.localModel||isPack(p)?'':button('cachePrices','Тарифы кэша',i))+button('remove','Удалить',i)+'</div></article>').join('');
  const groups=totals(budget);
  const max=field=>Math.max(0,...groups.map(r=>r[field]))||1;
  const limits={requests:max('requests'),tokens:max('tokens'),usd:max('usd')};
  const bar=(r,field,title)=>'<progress aria-label="'+title+'" value="'+r[field]+'" max="'+limits[field]+'"></progress>';
  const rows=groups.map(r=>'<tr><td>'+escape(r.provider+' · '+r.model+(r.profile?' · '+r.profile.slice(0,6):''))+'</td>'+
    (r.requests?'<td>'+r.requests+bar(r,'requests','Запросы')+'</td><td>'+r.tokens+(r.missing?' + ?':'')+bar(r,'tokens','Токены')+'</td>':'<td>—</td><td>—</td>')+
    (r.billingMode==='keyoneday-pack'?'<td>Пакет токенов</td></tr>':'<td>$'+r.usd.toFixed(6)+(r.unknown?' · нужна сверка':'')+(r.unallocated?' · часть суммы без разбивки':'')+bar(r,'usd','Известные расходы')+'</td></tr>')).join('');
  return '<div class="controls">'+button('keyoneday','Подключить KeyOneDay',null,true)+button('new','Добавить профиль')+button('compare','Сравнить ответы')+button('studio','Mango UI')+button('palette','Быстрые команды')+button('import','Перенести прежние настройки')+button('reload','Обновить')+'</div><h2>Мои модели</h2>'+
    (cards?'<div class="cards">'+cards+'</div>':'<p>Добавьте OpenAI, Claude, Kimi, Qwen или локальную модель. Для каждого подключения можно задать собственный лимит и тарифы.</p>')+
    '<h2>Выбор модели по задаче</h2><div class="cards"><article><strong>Основной профиль</strong><p>'+escape(current?label(current):'Не выбран')+'</p>'+
    Object.entries(roles).map(([role,title])=>'<p>'+title+' · '+escape(name(d.routes[role]))+'</p>').join('')+
    button('route','Настроить выбор')+'</article><article><strong>Резерв для проекта</strong><p>'+escape(d.backup?name(d.backup.from)+' → '+name(d.backup.to):'Выключен')+'</p><p>Доступность проверяется до отправки задачи. Платные запросы не повторяются.</p>'+
    button('backup','Настроить резерв')+'</article><article><strong>Codex</strong><p>'+escape(d.codex?.model||'Выберите профиль OpenAI')+'</p><p>Ревью в режиме чтения. Расходы учитываются отдельно от бюджета Mango.</p><div class="controls">'+button('codex','Настроить')+button('review','Ревью Codex')+'</div></article></div>'+
    '<h2>Инструменты проекта</h2><div class="controls">'+button('generate','Проект по описанию')+button('fix','Исправить сборку')+button('second','Второе ревью')+button('voice','Диктовка')+button('cline','Cline')+button('mcp','Сервер MCP')+'</div>'+
    '<h2>Расходы Mango в проекте</h2>'+(isPack(current)?'<p>KeyOneDay · расход по данным модели. Остаток пакета смотрите в личном кабинете.</p>':'')+
    (isPack(current)&&!budget.spent&&!budget.reserved?'':'<div class="metrics">$'+budget.spent.toFixed(6)+' из $'+budget.limit.toFixed(2)+' · резерв $'+budget.reserved.toFixed(6)+'</div>')+
    (budget.unknown?button('reconcile','Сверить списание'):'')+
    (rows?'<div class="scroll"><table class="usage-bars"><caption>Шкала каждого столбца соответствует наибольшему известному значению.</caption><thead><tr><th>Профиль</th><th>Запросы</th><th>Токены</th><th>Расход</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p>Запросов пока нет.</p>')+
    '<p>Расчёт по заданным тарифам. Без тарифа чтения кэша Chat и Responses используют верхнюю цену входа. Знак вопроса означает неполные данные. Cline, Codex и локальное автодополнение ведут собственный учёт.</p>';
}
async function document(v,content){
  await v.window.showTextDocument(await v.workspace.openTextDocument({language:'plaintext',content}),{preview:false});
}
function register(v,ctx,view,a){
  const profiles=a.profiles;
  async function center(){
    const root=a.root();await a.keyLoadPromise;
    const list=profiles.list,d={...profiles.data};
    if(d.backup?.root!==root)delete d.backup;
    const book=ledger(v,a,root);await book.initialize();
    if(root!==a.root())return;
    view.show('ai','Центр ИИ','Модели, задачи и расходы',[],render(list,profiles.active,d,book.snapshot(),ctx.globalState.get('mango.modelDiagnostics',[])),async(action,id)=>{
      if(root!==a.root())throw Error('Проект изменился');
      const p=Number.isInteger(id)?profiles.find(list[id]?.id):null;
      if(action==='studio'||action==='palette')return v.commands.executeCommand('mango.tools.'+action);
      if(action==='keyoneday')return connect(v,a);
      if(action==='new')await a.configure();
      else if(action==='import')await profiles.edit(()=>profiles.importLegacy());
      else if(action==='select'&&p)await profiles.edit(()=>profiles.select(p));
      else if(action==='cachePrices'&&p)await profiles.edit(()=>profiles.setCachePrices(p));
      else if(action==='change'&&p)await profiles.edit(async()=>{
        if(isPack(p))return change(v,a,p);
        const model=await v.window.showInputBox({title:'Основная модель · '+p.endpoint,prompt:'Используйте модель с подходящими тарифами. Модели отдельных задач сохранятся.',value:p.model});
        if(model?.trim()){
          const changed=require('./ai-profiles').cleanProfile({...p,model});
          await profiles.write({...profiles.data,list:profiles.list.map(q=>q.id===p.id?{...p,...changed}:q)});
          if(p.id===profiles.active)profiles.show(profiles.current,a.key);
        }
      });
      else if(action==='remove'&&p)await profiles.edit(async()=>{
        if(await v.window.showWarningMessage('Удалить профиль '+label(p)+' и его ключ?',{modal:true,detail:p.endpoint},'Удалить')==='Удалить')await profiles.forget(p.id,true);
      });
      else if((['test','question'].includes(action)&&p)||action==='compare'){
        const single=action==='test',compare=action==='compare';
        const chosen=!compare?[{p}]:await v.window.showQuickPick(list.map(p=>({label:label(p),detail:p.endpoint+' · '+p.id.slice(0,6),p})),{title:'Сравнить от двух до четырёх ответов параллельно',canPickMany:true});
        if(!chosen)return;
        if(compare&&(chosen.length<2||chosen.length>4))throw Error('Выберите от двух до четырёх профилей');
        const text=single?'Return only the result of 12 + 7 as digits.':await v.window.showInputBox({title:compare?'Одинаковая задача для моделей':'Вопрос для '+label(p),prompt:'Только текст. Файлы проекта не передаются.'});
        if(!text?.trim())return;
        const result=await ask(v,a,chosen.map(c=>c.p),text,single?'Проверить генерацию':compare?'Сравнить ответы':'Спросить без файлов',{limit:single?64:512});
        if(result){
          const next=result.map(r=>{const p=chosen.find(c=>c.p.id===r.profile)?.p;return {endpoint:p?.endpoint,model:r.model,summary:new Date().toISOString()+' · '+r.ms+' мс · TTFT '+(r.performance?.ttftMs==null?'не измерено':r.performance.ttftMs+' мс'),performance:r.performance};});
          const old=ctx.globalState.get('mango.modelDiagnostics',[]).filter(row=>!next.some(n=>n.endpoint===row.endpoint&&n.model===row.model));
          await ctx.globalState.update('mango.modelDiagnostics',[...next,...old].slice(0,20));
          await center();return document(v,(single?'Контрольный ответ · '+(result[0].ok&&result[0].text.trim()==='19'?'совпадает':'проверьте результат')+'\n\n':'')+report(result));}
      }else if(action==='route')await profiles.edit(async()=>{
        const choice=await v.window.showQuickPick(Object.entries(roles).map(([role,label])=>({role,label})),{title:'Выбор профиля для задачи'});
        if(!choice)return;
        const item=await v.window.showQuickPick([{label:'Использовать основной профиль'},...list.map(p=>({label:label(p),detail:p.endpoint,id:p.id}))],{title:choice.label+' · куда передавать контекст проекта'});
        if(item)await profiles.write({...profiles.data,routes:{...profiles.data.routes,[choice.role]:item.id}});
      });
      else if(action==='backup')await profiles.edit(async()=>{
        const primary=profiles.current;if(!primary)throw Error('Сначала выберите основной профиль');
        const choice=await v.window.showQuickPick([{label:'Выключить резерв'},...list.filter(q=>q.id!==primary.id).map(q=>({label:label(q),detail:q.endpoint,p:q}))],{title:'Резервный профиль для текущего проекта'});
        if(!choice)return;
        if(choice.p&&await v.window.showWarningMessage('Разрешить резервному профилю получать задачи проекта?',{modal:true,detail:root+'\n'+choice.p.endpoint+'\nПри недоступности основного API выбранные файлы и запросы могут быть переданы этой модели. После начала генерации повторов нет.'},'Разрешить')!=='Разрешить')return;
        await profiles.write({...profiles.data,backup:choice.p?{root,from:primary.id,to:choice.p.id}:undefined});
      });
      else if(action==='codex')await profiles.edit(async()=>{
        const selected=await profiles.choose('Профиль для Codex',q=>!q.localModel&&q.providerKind!=='anthropic'&&q.endpoint==='https://api.openai.com/v1');
        if(!selected)return;
        const model=await v.window.showInputBox({title:'Модель Codex',value:profiles.data.codex?.model||selected.model});
        if(model?.trim())await profiles.write({...profiles.data,codex:{id:selected.id,model:model.trim()}});
      });
      else if(action==='review')return v.commands.executeCommand('mango.codexReview');
      else if(action==='cline')return require('./assistant-hub').cline(v);
      else if(action==='mcp')return require('./mcp-client').open(v,a);
      else if(action==='reconcile')await a.reconcileBudget();
      else if(['fix','second','generate','voice'].includes(action))return require('./ai-actions').run(action,v,a);
      await center();
    });
  }
  return {ai:center};
}
module.exports={register,render};

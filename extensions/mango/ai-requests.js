'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {hash}=require('./policy');
const {isPack}=require('./keyoneday');
const prepaid=p=>p.billingMode==='keyoneday-pack'&&p.provider==='KeyOneDay';
const {kind,label}=require('./ai-profiles');

function ledger(v,a,root=a.root()){
  return new (a.core().Ledger)(v.workspace.getConfiguration('mango').get('budget',1),{
    directory:path.join(a.context.globalStorageUri.fsPath,'sessions'),sessionId:'workspace-'+hash(root).slice(0,48)});
}

function totals(state){
  const groups=new Map(),pending=new Map();
  const rowFor=p=>{
    const group=JSON.stringify([p.profile,p.provider,p.model,p.billingMode]);
    if(!groups.has(group))groups.set(group,{...(prepaid(p)?{billingMode:p.billingMode}:{}),provider:p.provider||'Архив',model:p.model||'—',profile:p.profile,requests:0,usd:0,tokens:0,unknown:0,missing:0});
    return groups.get(group);
  };
  const add=(p,cost,tokens,unallocated=false)=>{
    const row=rowFor(p);row.requests++;
    if(prepaid(p))row.usd=null;
    else if(unallocated)row.unallocated=true;
    else if(Number.isFinite(cost)&&cost>=0)row.usd+=cost;else row.unknown++;
    if(Number.isSafeInteger(tokens)&&tokens>=0)row.tokens+=tokens;else row.missing++;
  };
  const record=(p,e={})=>{
    const parts=e.parts??p.parts;
    if(!parts?.length)return add(p,e.costUsd,e.tokens??p.tokens);
    if(e.type!=='model.reconciled'){
      for(const part of parts)add(part,part.costUsd,part.tokens);
      return;
    }
    // A receipt covers the entire batch. Only one missing cost can be inferred.
    const known=parts.reduce((sum,part)=>sum+(part.costUsd??0),0);
    const missing=parts.filter(part=>!prepaid(part)&&part.costUsd==null).length;
    const delta=e.costUsd-known;
    const roundoff=Number.EPSILON*Math.max(e.costUsd,known)*parts.length;
    const conflicts=delta < -roundoff||(!missing&&delta>roundoff);
    const remainder=conflicts?e.costUsd:delta>roundoff?delta:0;
    const unallocated=remainder>0&&(conflicts||missing>1);
    for(const part of parts){
      if(prepaid(part))add(part,null,part.tokens);
      else if(part.costUsd==null||(conflicts&&part.costUsd>0))add(part,remainder,part.tokens,unallocated);
      else add(part,part.costUsd,part.tokens);
    }
    if(unallocated)rowFor({provider:'Сверка',model:'Сумма без разбивки'}).usd+=remainder;
  };
  for(const e of state.events){
    if(e.type==='model.reserved')pending.set(e.requestId,e);
    if(e.type==='model.cost_unknown')pending.set(e.requestId,{...pending.get(e.requestId),parts:e.parts,tokens:e.tokens});
    if(!['model.reconciled','model.settled'].includes(e.type))continue;
    const p=pending.get(e.requestId)||{};pending.delete(e.requestId);
    record(p,e);
  }
  for(const p of pending.values())record(p);
  return [...groups.values()];
}
function make(p,key,limit){
  const settings={billingMode:p.billingMode,providerKind:p.providerKind,apiKey:key,model:p.model,endpoint:p.endpoint,local:p.localModel,cachePrices:p.cachePrices,
    inputUsdPerMillion:p.localModel?0:p.inputPrice,outputUsdPerMillion:p.localModel?0:p.outputPrice,
    maxOutputTokens:limit,timeoutMs:60000};
  const file={anthropic:'anthropic-provider',openai:'provider',responses:'responses-provider'}[p.providerKind];
  const moduleName={anthropic:'AnthropicProvider',openai:'OpenAIProvider',responses:'ResponsesProvider'}[p.providerKind];
  const src=require('node:fs').existsSync(path.join(__dirname,'core/index.cjs'))?'./core/':'../../packages/core/';
  const Provider=require(src+file+'.cjs')[moduleName];
  return new Provider(settings);
}
function info(p){return {profile:p.id,provider:kind(p),model:p.model,...(isPack(p)?{billingMode:p.billingMode}:{})};}
async function batch(jobs,messages,budget,signal){
  if(!jobs.length||jobs.length>4)throw Error('Выберите от одного до четырёх профилей');
  const id=randomUUID();
  const caps=jobs.map(({p,client})=>{
    const cap=client.ceiling(messages,[]);
    if(isPack(p)){
      if(client.billingMode!==p.billingMode||cap!==0)throw Error('Проверьте пакет KeyOneDay');
      return 0;
    }
    if(!Number.isFinite(cap)||cap<0||cap>p.taskBudget)throw Error('Превышен лимит профиля · '+label(p));
    return cap;
  });
  const total=caps.reduce((a,b)=>a+b,0);
  signal.throwIfAborted();
  const group=jobs.every(j=>isPack(j.p))?{provider:'KeyOneDay',billingMode:'keyoneday-pack'}:{provider:'Сравнение'};
  await budget.reserve(total,id,jobs.length===1?info(jobs[0].p):{...group,model:'Группа моделей'});
  const answers=await Promise.all(jobs.map(async({p,client},i)=>{
    const start=Date.now();
    try{
      const r=await client.complete(messages,[],{signal});
      const valid=!isPack(p)&&Number.isFinite(r.costUsd)&&r.costUsd>=0&&r.costUsd<=caps[i]+1e-9;
      const ms=Date.now()-start;
      const output=r.usage?.completion_tokens ?? r.usage?.output_tokens;
      const tokens=r.usage?.total_tokens;
      return {...info(p),ms,text:r.text,costUsd:valid?r.costUsd:null,
        performance:{ttftMs:Number.isFinite(r.performance?.ttftMs)&&r.performance.ttftMs>=0?r.performance.ttftMs:null,coldStart:'unknown',outputTokens:Number.isSafeInteger(output)&&output>=0?output:null,endToEndTokensPerSecond:Number.isSafeInteger(output)&&output>=0&&ms>0?output/(ms/1000):null},
        tokens:Number.isSafeInteger(tokens)&&tokens>=0?tokens:undefined,ok:!!r.text?.trim()&&!r.toolCalls.length};
    }catch(e){
      return {...info(p),ms:Date.now()-start,ok:false,costUsd:p.localModel?0:null,
        ...(isPack(p)&&e?.billingMode===p.billingMode&&Number.isSafeInteger(e?.usage?.total_tokens)&&e.usage.total_tokens>=0?{tokens:e.usage.total_tokens}:{}),
        text:signal.aborted?'Остановлено':e?.message||'Ошибка запроса'};
    }
  }));
  const dollars=answers.filter(r=>!prepaid(r));
  const cost=dollars.every(r=>r.costUsd!==null)?dollars.reduce((n,r)=>n+r.costUsd,0):null;
  const parts=answers.map(({profile,provider,model,costUsd,tokens,billingMode})=>({profile,provider,model,costUsd,tokens,...(billingMode?{billingMode}:{})}));
  await budget.settle(cost,id,{parts});
  return answers;
}
// Only user-approved text goes into these requests. No workspace tools are exposed.
async function ask(v,a,profiles,text,title,{limit=480,preview=false}={}){
  if(!profiles.length||profiles.length>4||!text?.trim()||text.length>32000)throw Error('Проверьте текст и выбор профилей');
  if(a.running||a.aiRunning||a.profiles.busy)throw Error('Сначала завершите текущую задачу');
  const root=a.root(),controller=new AbortController();
  a.aiRunning=controller;
  try{
    const jobs=[];
    for(const p of profiles)jobs.push({p,client:make(p,await a.profiles.key(p),limit)});
    if(a.clean(text)!==text||a.core().redact(text,a.keys())!==text)throw Error('Уберите приватные данные из запроса');
    const messages=[{role:'user',content:text}];
    const max=jobs.reduce((total,j)=>total+j.client.ceiling(messages,[]),0);
    if(preview){
      const document=await v.workspace.openTextDocument({language:'plaintext',content:text});
      await v.window.showTextDocument(document,{preview:true});
    }
    const pricing=[profiles.some(isPack)?'KeyOneDay · расход из пакета токенов':'',profiles.some(p=>!isPack(p))?'Верхняя оценка по вашим тарифам · $'+max.toFixed(6):''].filter(Boolean).join('\n');
    const detail=profiles.map(p=>label(p)+' · '+p.endpoint).join('\n')+'\n\n'+pricing+'\n'+(preview?'Отправится показанный исходный снимок.':'Будет отправлен только введённый текст.');
    if(await v.window.showInformationMessage(title,{modal:true,detail},'Отправить')!=='Отправить')return;
    if(a.root()!==root||profiles.some(p=>!a.profiles.find(p.id)))throw Error('Изменились проект или настройки');
    const rows=await v.window.withProgress({location:v.ProgressLocation.Notification,title,cancellable:true},async(_,token)=>{
      const listener=token.onCancellationRequested(()=>controller.abort());
      try{return await batch(jobs,messages,ledger(v,a,root),controller.signal);}
      finally{listener.dispose();}
    });
    if(a.root()!==root)return;
    return rows.map(r=>({...r,text:a.clean(r.text||'Нет ответа')}));
  }finally{a.aiRunning=null;}
}
function report(rows){
  return rows.map(r=>[r.provider+' · '+r.model,'Время · '+r.ms+' мс   Токены · '+(r.tokens??'нет данных')+
    (prepaid(r)?'   Пакет токенов':'   Расход · '+(r.costUsd===null?'нужна сверка':'$'+r.costUsd.toFixed(6))),
    'TTFT '+(r.performance?.ttftMs==null?'не измерено':r.performance.ttftMs+' мс')+' · холодный старт не измерен',
    'Выходных токенов в секунду всего запроса · '+(r.performance?.endToEndTokensPerSecond?.toFixed(2)??'нет данных')+'. Это не скорость декодирования и не оценка качества.',r.ok?'Ответ получен':'Ошибка',r.text].join('\n')).join('\n\n────────────\n\n');
}
module.exports={make,ledger,totals,batch,ask,report};

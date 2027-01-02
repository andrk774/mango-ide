'use strict';
const {randomUUID}=require('node:crypto');
const {endpoint,presets}=require('./model-settings');
const pricing=require('node:fs').existsSync(require('node:path').join(__dirname,'core/provider-pricing.cjs'))?
  require('./core/provider-pricing.cjs'):require('../../packages/core/provider-pricing.cjs');
const {isPack,validModel}=require('./keyoneday');
function guard(p){
  if(p?.billingMode!==undefined&&(!isPack(p)||!validModel(p.model)))throw Error('Проверьте профиль KeyOneDay');
}
const stateKey='mango.ai.profiles.v1';
const fields=['providerKind','localModel','model','explainModel','fixModel','planModel','endpoint','taskBudget','inputPrice','outputPrice','cachePrices','pricingSource'];
const kind=p=>p.localModel?'local':
  (presets.find(item=>p.providerKind===item.kind&&p.endpoint===item.endpoint)?.label.split(' ')[0]||p.providerKind);
const label=p=>({Kimi:'Kimi',Qwen:'Qwen',KeyOneDay:'KeyOneDay',anthropic:'Claude',responses:'OpenAI Responses',openai:'Chat Completions',local:'Локальная модель'}[kind(p)]||'Модель')+' · '+p.model;
function config(v,p){
  const fallback=v.workspace.getConfiguration('mango');
  return {get:(key,def)=>p&&fields.includes(key)?p[key]??def:fallback.get(key,def)};
}
function cleanProfile(values){
  const p=Object.fromEntries(fields.filter(k=>Object.hasOwn(values,k)).map(k=>[k,values[k]]));
  p.localModel=!!p.localModel;
  p.endpoint=endpoint(p.endpoint,p.localModel);
  if(!['openai','anthropic','responses'].includes(p.providerKind)||p.localModel&&p.providerKind!=='openai')throw Error('Неверный протокол');
  for(const name of ['model','planModel','explainModel','fixModel']){
    const m=p[name]||'';
    if(typeof m!=='string'||m.length>180||/[\r\n\0]/.test(m))throw Error('Проверьте имя модели');
    p[name]=m.trim();
  }
  if(values.billingMode!==undefined){
    guard(values);
    p.billingMode=values.billingMode;
    for(const k of ['taskBudget','inputPrice','outputPrice','cachePrices','pricingSource'])delete p[k];
    p.planModel=p.explainModel=p.fixModel='';
    return p;
  }
  if(!p.model||!Number.isFinite(p.taskBudget)||p.taskBudget<=0||p.taskBudget>100)throw Error('Проверьте модель и лимит');
  if(!p.localModel&&![p.inputPrice,p.outputPrice].every(x=>Number.isFinite(x)&&x>0))throw Error('Укажите цены модели');
  if(p.cachePrices!==undefined)pricing.validateCachePrices(p.cachePrices);
  return p;
}
const slot=p=>'mango.ai.'+p.id+'.key';
class Profiles{
  constructor(v,a){
    this.v=v;this.a=a;this.store=a.context.globalState;this.memory=new Map();
    this.active=this.data.active;
  }
  get data(){return this.store.get(stateKey)||{list:[],routes:{}};}
  get list(){return this.data.list;}
  find(id){return this.list.find(p=>p.id===id);}
  get current(){return this.find(this.active);}
  async write(next){await this.store.update(stateKey,next);}
  async edit(task){
    if(this.busy||this.a.running||this.a.aiRunning)throw Error('Сначала завершите текущую задачу');
    this.busy=true;
    try{await this.a.keyLoadPromise;return await task();}
    finally{this.busy=false;}
  }
  async restore(){
    const p=this.current;
    guard(p);
    if(!p)return '';
    if(p.localModel)return '';
    const key=p.persist?await this.a.vault.load(slot(p)):'';
    if(key)this.memory.set(p.id,key);
    return key||'';
  }
  async key(p,ask=true){
    guard(p);
    if(!p||p.localModel)return '';
    let key=this.memory.get(p.id);
    if(!key&&p.persist)key=await this.a.vault.load(slot(p));
    if(!key&&ask)key=await this.v.window.showInputBox({title:label(p),prompt:'Ключ на текущий сеанс · '+p.endpoint,password:true,ignoreFocusOut:true});
    if(!key?.trim())throw Error('Для выбранного профиля нужен ключ');
    this.memory.set(p.id,key.trim());
    if(p.id===this.active&&this.a.key!==key.trim())this.show(p,key.trim());
    return key.trim();
  }
  show(p,key){
    this.active=p?.id;this.a.key=key||'';
    this.a.state=p?label(p)+' · '+(p.localModel||key?'Готово':'Нужен ключ'):'Выберите профиль ИИ';
    this.a.publish();
  }
  async add(values,key,persist){
    const p={...cleanProfile(values),id:randomUUID(),persist:!!persist&&!values.localModel};
    if(!p.localModel&&!key?.trim())throw Error('Не указан ключ');
    let warning=false;
    if(p.persist){
      try{await this.a.vault.save(key.trim(),slot(p));}
      catch{await this.a.vault.clear(slot(p));p.persist=false;warning=true;}
    }
    try{await this.write({...this.data,active:p.id,list:[...this.list,p]});}
    catch(e){if(p.persist)await this.a.vault.clear(slot(p));throw e;}
    if(!p.localModel)this.memory.set(p.id,key.trim());
    this.show(p,p.localModel?'':key.trim());
    if(warning)this.v.window.showWarningMessage('Защищённое хранилище недоступно. Ключ доступен до закрытия окна.');
    return p;
  }
  async importLegacy(){
    // The old slot was shared across providers. Only use the user's own settings.
    const cfg=this.v.workspace.getConfiguration('mango');
    const values=Object.fromEntries(fields.map(k=>{
      const entry=cfg.inspect(k);
      return [k,entry?.globalValue??entry?.defaultValue];
    }));
    const p=cleanProfile(values);
    const detail=label(p)+'\n'+p.endpoint+'\n'+(p.localModel?'Ключ не нужен.':'Прежний ключ будет привязан к этому адресу. Убедитесь, что он принадлежит выбранному провайдеру.');
    if(await this.v.window.showWarningMessage('Перенести прежние настройки в новый профиль?',{modal:true,detail},'Перенести')!=='Перенести')return;
    const key=p.localModel?'':await this.a.vault.load();
    if(!p.localModel&&!key)throw Error('У сохранённых настроек нет ключа. Добавьте профиль вручную.');
    const next=await this.add(p,key,!p.localModel);
    if(next.persist)await this.a.vault.clear();
    return next;
  }
  async select(p){
    const key=await this.key(p);
    if(!this.find(p.id))throw Error('Профиль удалён');
    await this.write({...this.data,active:p.id});this.show(p,key);
  }
  async setCachePrices(p){
    if(p.localModel||isPack(p))return;
    const models=[...new Set([p.model,p.planModel,p.explainModel,p.fixModel].filter(Boolean))];
    const model=models.length===1?p.model:await this.v.window.showQuickPick(models,{title:'Тарифы кэша · выберите модель'});
    if(!model)return;
    const anthropic=p.providerKind==='anthropic';
    const fields=[['read','Чтение кэша']];
    if(anthropic)fields.push(['write','Запись кэша на 5 минут или без разбивки'],['write1h','Запись кэша на 1 час']);
    const prompt='USD за миллион токенов. 0 — бесплатно. '+(anthropic?'Без цены потребуется сверка при таком расходе.':'Без цены применяется верхняя цена входа.');
    const rates={},number=s=>Number(s.trim().replace(',','.'));
    for(const [name,title] of fields){
      const value=await this.v.window.showInputBox({title:title+' · '+model,prompt,ignoreFocusOut:true,
        value:String(p.cachePrices?.[model]?.[name]??''),
        validateInput:s=>Number.isFinite(number(s))&&number(s)>=0?null:'Введите неотрицательное число или оставьте поле пустым'});
      if(value===undefined)return;
      if(value.trim())rates[name]=number(value);
    }
    const cachePrices={...p.cachePrices,[model]:rates};
    if(!Object.keys(rates).length)delete cachePrices[model];
    pricing.validateCachePrices(cachePrices);
    await this.write({...this.data,list:this.list.map(q=>q.id===p.id?{...q,cachePrices}:q)});
  }
  async forget(id,remove=false){
    const p=this.find(id);if(!p)return;
    if(p.persist)await this.a.vault.clear(slot(p));
    this.memory.delete(id);
    if(this.active===id)this.show(remove?undefined:p,'');
    const d=this.data;
    const list=remove?d.list.filter(t=>t.id!==id):d.list.map(t=>t.id===id?{...t,persist:false}:t);
    const routes=Object.fromEntries(Object.entries(d.routes).filter(([,ref])=>ref!==id));
    await this.write({...d,list,routes,active:remove&&d.active===id?undefined:d.active,
      backup:d.backup?.from===id||d.backup?.to===id?undefined:d.backup,codex:d.codex?.id===id?undefined:d.codex});
  }
  async choose(title,filter=()=>true){
    const items=this.list.filter(filter).map(p=>({label:label(p),detail:p.endpoint+' · '+p.id.slice(0,6),p}));
    if(!items.length)throw Error('Добавьте подходящий профиль в Центре ИИ');
    return (await this.v.window.showQuickPick(items,{title}))?.p;
  }
  // Decide before sending a prompt. Never replay a possibly billed generation.
  async route(role,root){
    if(this.busy)throw Error('Завершите настройку профилей');
    const d=this.data,ref=d.routes[role]||this.active;
    let p=this.find(ref);
    if(!p)throw Error('Выберите профиль в Центре ИИ');
    let key=await this.key(p);
    const b=d.backup;
    if(b?.from===p.id&&b.root===root&&this.find(b.to)){
      const ok=await require('./model-probe').available(p,key);
      if(!ok&&!this.a.cancelled){
        p=this.find(b.to);key=await this.key(p);
        this.v.window.showInformationMessage('Выбран резервный профиль · '+label(p));
      }
    }
    return {p,key};
  }
}
module.exports={Profiles,config,kind,label,cleanProfile,stateKey};

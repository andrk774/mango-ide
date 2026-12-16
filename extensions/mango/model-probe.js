'use strict';
const {endpoint}=require('./model-settings');
async function probe(config,key,{fetch:transport=globalThis.fetch}={}){
 const local=!!config.localModel,kind=config.providerKind||'openai',base=endpoint(config.endpoint,local);
 if(!['openai','responses','anthropic'].includes(kind)||!config.model)throw Error('Выберите протокол и модель');
 if(!local&&!key)throw Error('Ключ модели не настроен');
 const headers=local?{}:kind==='anthropic'?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+key};
 let response;try{response=await transport(base+'/models'+(kind==='anthropic'?'?limit=100':''),{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw Object.assign(Error('Не удалось связаться с API модели. Проверьте адрес и сеть.'),{unreachable:true});}
 if(!response.ok)await response.body?.cancel();
 if(!response.ok)return {reachable:true,httpStatus:response.status,authorized:[401,403].includes(response.status)?false:null,catalogAvailable:false,modelAvailable:null,generationTested:false,message:response.status===404?'Каталог моделей не поддерживается этим API. Генерация не проверена.':'API вернул HTTP '+response.status};
 let raw='',size=0;const decoder=new TextDecoder();try{for await(const chunk of response.body){size+=chunk.byteLength;if(size>256*1024)throw Error('Каталог слишком большой');raw+=decoder.decode(chunk,{stream:true});}raw+=decoder.decode();}catch{throw Error('Не удалось прочитать ограниченный каталог моделей');}
 let catalog;try{catalog=JSON.parse(raw);}catch{throw Error('Каталог моделей не является JSON');}
 const rows=Array.isArray(catalog.data)?catalog.data:[],ids=new Set(rows.map(x=>x.id).filter(x=>typeof x==='string'));
 const selected=[...new Set([config.model,config.explainModel,config.fixModel,config.planModel].filter(Boolean))];
 return {reachable:true,httpStatus:response.status,authorized:true,catalogAvailable:Array.isArray(catalog.data),models:selected.map(model=>({model,inCatalog:ids.has(model)})),modelAvailable:ids.has(config.model)?true:null,generationTested:false,capabilities:{configuredProtocol:kind,toolCalling:'not_tested',structuredOutput:'not_tested'},local,pricingConfigured:local||[config.inputPrice,config.outputPrice].every(x=>typeof x==='number'&&Number.isFinite(x)&&x>0),taskBudgetUsd:config.taskBudget,message:'Проверены соединение и каталог. Генерация, инструменты и JSON-контракты этим запросом не проверяются.'};
}
async function open(v,assistant,w){
 await assistant.keyLoadPromise;
 if(assistant.profiles&&!assistant.profiles.current)throw Error('Выберите профиль в Центре ИИ');
 const cfg=require('./ai-profiles').config(v,assistant.profiles?.current),names=['localModel','providerKind','endpoint','model','explainModel','fixModel','planModel','inputPrice','outputPrice','taskBudget'];
 const result=await probe(Object.fromEntries(names.map(name=>[name,cfg.get(name)])),assistant.key);
 await w.reportText('Проверка подключения модели',JSON.stringify(result,null,2));
}
async function available(p,key,options){
 try{
   const r=await probe(p,key,options);
   if(r.authorized===false)throw Error('Проверьте доступ к профилю');
   return ![408,429,500,502,503,504].includes(r.httpStatus);
 }catch(e){if(e.unreachable)return false;throw e;}
}
module.exports={probe,open,available};

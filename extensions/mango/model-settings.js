'use strict';
const presets=[
  {label:'Kimi · Moonshot AI',kind:'openai',local:false,endpoint:'https://api.moonshot.ai/v1',model:'kimi-k2.5'},
  {label:'Qwen · Alibaba Cloud International',kind:'openai',local:false,endpoint:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',model:'qwen-plus'},
  {label:'KeyOneDay · Claude',kind:'anthropic',local:false,endpoint:'https://api.keyoneday.ru/v1',model:'claude-sonnet-5'},
  {label:'KeyOneDay · Opus 5',description:'Сверьте ID модели и тариф с провайдером',kind:'anthropic',local:false,endpoint:'https://api.keyoneday.ru/v1',model:'claude-opus-5'}
];
function endpoint(value,local=false) {
  if(typeof value!=='string'||!URL.canParse(value))throw Error('Введите полный адрес API');
  const url=new URL(value),loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||!['http:','https:'].includes(url.protocol)||local&&!loopback||url.protocol==='http:'&&!(local&&loopback))throw Error('Используйте HTTPS без логина, пароля и параметров. Локальная модель доступна только на этом компьютере.');
  return url.href.replace(/\/$/,'');
}
async function configure(v,assistant){
  if(assistant.profiles){
    const p=await assistant.profiles.edit(()=>form(v,assistant));
    if(require('./keyoneday').isPack(p))await v.commands.executeCommand('mango.open');
    return p;
  }
  return form(v,assistant);
}
async function form(v,assistant){
  if(assistant.running)throw Error('Сначала остановите текущую задачу');
  const config=v.workspace.getConfiguration('mango');
  const quick={label:'KeyOneDay · Пакет токенов',description:'Только ключ и модель',quick:true};
  const options=assistant.profiles?[quick]:[];
  const type=await v.window.showQuickPick([...options,{label:'OpenAI / совместимый HTTPS API',local:false,kind:'openai'},{label:'OpenAI Responses API',local:false,kind:'responses'},{label:'Anthropic / Claude Messages API',local:false,kind:'anthropic'},{label:'Локальная модель (Ollama / LM Studio)',local:true,kind:'openai'},...presets.map(p=>p.label.startsWith('KeyOneDay')?{...p,description:'Расширенная настройка с тарифами в USD'}:p)],{title:'Провайдер модели'});if(!type)return;
  if(type.quick)return require('./keyoneday').setup(v,assistant);
  const address=await v.window.showInputBox({title:'Базовый адрес API',prompt:'Укажите адрес с /v1. Путь запроса добавляется автоматически.',value:type.endpoint??(type.local?'http://127.0.0.1:11434/v1':type.kind==='anthropic'?'https://api.anthropic.com/v1':'https://api.openai.com/v1'),validateInput:value=>{try{endpoint(value,type.local);return null;}catch(e){return e.message;}}});if(address===undefined)return;
  const values={endpoint:endpoint(address,type.local),localModel:type.local,providerKind:type.kind};
  let previousEndpoint;
  try{previousEndpoint=endpoint(config.get('endpoint'),type.local);}catch{/* Ignore missing or invalid legacy settings. */}
  const sameProvider=!type.endpoint&&previousEndpoint===values.endpoint&&
    type.kind===config.get('providerKind','openai')&&type.local===config.get('localModel',false);
  let reusePrices=sameProvider;
  for(const [key,title] of [['model','Основная модель'],['explainModel','Модель для объяснений и Docs AI (пусто — основная)'],['fixModel','Модель для исправлений (пусто — основная)'],['planModel','Модель для планирования (пусто — основная)']]){
    const initial=sameProvider?config.get(key,''):(key==='model'&&type.endpoint===values.endpoint?type.model:'');
    const value=await v.window.showInputBox({title,value:initial,ignoreFocusOut:true});if(value===undefined)return;if(key==='model'&&!value.trim())throw Error('Укажите основную модель');values[key]=value.trim();
    if(values[key]!==initial)reusePrices=false;
  }
  const budget=await v.window.showInputBox({title:'Лимит USD на одну задачу',value:String(config.get('taskBudget',0.25)),validateInput:s=>Number.isFinite(Number(s))&&Number(s)>=.001&&Number(s)<=100?null:'От 0.001 до 100 USD'});if(budget===undefined)return;values.taskBudget=Number(budget);
  let key='',persist=false;
  if(!type.local){
    for(const [name,title] of [['inputPrice','Верхняя цена входа USD / миллион токенов (для всех выбранных моделей)'],['outputPrice','Верхняя цена выхода USD / миллион токенов (для всех выбранных моделей)']]){
      const price=await v.window.showInputBox({title,value:reusePrices?String(config.get(name,0)):'',validateInput:x=>Number.isFinite(Number(x))&&Number(x)>0?null:'Укажите положительную верхнюю цену'});if(price===undefined)return;values[name]=Number(price);
    }
    const source=await v.window.showInputBox({title:'Источник и дата проверки тарифов',value:reusePrices?config.get('pricingSource',''):''});if(!source?.trim())return;values.pricingSource=source;
    key=await v.window.showInputBox({title:'API-ключ выбранного провайдера',prompt:'Адрес для запросов — '+values.endpoint,password:true,ignoreFocusOut:true});if(!key?.trim())return;key=key.trim();
    if(assistant.vault.supported){const destination=await v.window.showQuickPick(['Только текущий сеанс','Системное защищённое хранилище'],{title:'Хранение ключа'});if(!destination)return;persist=destination==='Системное защищённое хранилище';}
  }
  if(assistant.profiles)return assistant.profiles.add(values,key,persist);
  // All input is collected before changing settings. Never reuse a previous provider's key.
  await assistant.vault.clear();assistant.key='';
  for(const [name,value] of Object.entries(values))await config.update(name,value,v.ConfigurationTarget.Global);
  assistant.key=key;
  if(persist){try{await assistant.vault.save(key);}catch{await v.window.showWarningMessage('Защищённое хранилище недоступно. Новый ключ оставлен только на текущий сеанс.');}}

  assistant.state=type.local?'Локальная модель выбрана; API-ключ не отправляется':'Настройки модели обновлены';assistant.publish();
}
module.exports={endpoint,configure,presets};

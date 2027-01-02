'use strict';
const endpoint='https://api.keyoneday.ru/v1';
const billingMode='keyoneday-pack';
const isPack=p=>p?.billingMode===billingMode&&p.providerKind==='anthropic'&&p.localModel===false&&p.endpoint===endpoint;
const keyError=s=>typeof s==='string'&&/^[A-Za-z0-9_.~+\/=-]{8,1024}$/.test(s.trim())&&!s.includes('://')?null:'Вставьте один API-ключ без пробелов и адреса сайта';
const validModel=(s,key)=>typeof s==='string'&&/^claude-[a-z0-9][a-z0-9._-]{0,159}$/i.test(s.trim())&&(!key||!s.includes(key));
async function pickModel(v,key,current){
  const options=[
    {label:'Opus 5',description:'claude-opus-5'},
    {label:'Sonnet 5',description:'claude-sonnet-5'},
    {label:'Sonnet 5.6',description:'claude-sonnet-5.6'}
  ];
  if(current&&!options.some(o=>o.description===current))options.unshift({label:current,description:current});
  const selected=await v.window.showQuickPick([...options,{label:'Другая модель Claude…',custom:true}],{
    title:current?'KeyOneDay · Выбор модели':'KeyOneDay · 2 из 2 · Модель',
    placeHolder:'Выберите модель, доступную для вашего ключа',ignoreFocusOut:true
  });
  if(!selected)return;
  const model=selected.custom?await v.window.showInputBox({title:'Модель KeyOneDay',prompt:'Точный ID из кабинета провайдера',placeHolder:'claude-opus-5',ignoreFocusOut:true,
    validateInput:s=>validModel(s,key)?null:'Введите ID вида claude-opus-5'}):selected.description;
  if(model===undefined)return;
  if(!validModel(model,key))throw Error('Проверьте название модели');
  return model.trim();
}
async function setup(v,a){
  const persist=!!a.vault?.supported;
  const input=await v.window.showInputBox({title:'KeyOneDay · 1 из 2 · API-ключ',password:true,ignoreFocusOut:true,
    placeHolder:'Вставьте ключ и нажмите Enter',validateInput:keyError,
    prompt:endpoint+' · '+(persist?'Сохранится в защищённом хранилище редактора.':'Только на этот сеанс.')+' Расход в токенах.'});
  if(input===undefined)return;
  if(keyError(input))throw Error(keyError(input));
  const key=input.trim(),model=await pickModel(v,key);
  if(!model)return;
  return a.profiles.add({endpoint,providerKind:'anthropic',localModel:false,model,billingMode},key,persist);
}
async function change(v,a,p){
  if(!isPack(p))throw Error('Проверьте настройки пакета KeyOneDay');
  const model=await pickModel(v,a.profiles.memory.get(p.id),p.model);
  if(!model)return;
  if(!a.profiles.find(p.id))throw Error('Профиль удалён');
  await a.profiles.write({...a.profiles.data,list:a.profiles.list.map(q=>q.id===p.id?{...q,model}:q)});
  if(p.id===a.profiles.active)a.profiles.show(a.profiles.current,a.key);
  return a.profiles.find(p.id);
}
async function connect(v,a,switchIfReady=false){
  const p=await a.profiles.edit(()=>switchIfReady&&a.key&&isPack(a.profiles.current)?change(v,a,a.profiles.current):setup(v,a));
  if(p)await v.commands.executeCommand('mango.open');
  return p;
}
module.exports={connect,setup,isPack,change,keyError,validModel};

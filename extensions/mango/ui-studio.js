'use strict';
const {escape}=require('./tool-view');
const {ask}=require('./ai-requests');
const registry=require('./agentic-ui');
const presets=[
  ['status','Экран ошибки','Страница не найдена','Проверьте адрес или вернитесь на главную.','На главную'],
  ['dock','Панель разделов','Быстрый доступ','Выберите рабочий раздел.','Музыка'],
  ['theme','Переключатель','Оформление','Настройка для текущего устройства.','Тёмная тема'],
  ['notice','Уведомление','Есть изменения','Обновлена обложка альбома.','Подробнее'],
  ['transfer','Загрузка','Файлы проекта','Демонстрация передачи файла.','Получено 64%'],
  ['album','Галерея','Коллекция','Выберите обложку.','Альбом'],
  ['code','Код','Фрагмент кода','Настройки компонента','Показать код'],
  ['details','Панель настроек','Настройки','Параметры воспроизведения.','Качество видео']
];
const defaults=i=>({kind:presets[i][0],title:presets[i][2],body:presets[i][3],action:presets[i][4],accent:'#245bea',radius:18});
function parse(text){
  let data;
  try{data=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{}
  if(!data||!presets.some(([key])=>key===data.kind)||!/^#[0-9a-f]{6}$/i.test(String(data.accent))||typeof data.accent!=='string'||
    !Number.isInteger(data.radius)||data.radius<0||data.radius>36||
    ['title','body','action'].some(k=>typeof data[k]!=='string'||!data[k].trim()||data[k].length>180))
    throw Error('Модель вернула неподходящее описание. Предыдущий макет сохранён.');
  const {kind,title,body,action,accent,radius}=data;
  return {kind,title,body,action,accent,radius};
}
function ink(color){
  const rgb=color.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(t=>t<=.04045?t/12.92:((t+.055)/1.055)**2.4);
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722>.179?'#000':'#fff';
}
function component(input){
  const design=parse(JSON.stringify(input));
  const {kind,accent,radius}=design;
  const [title,body,action]=[design.title,design.body,design.action].map(escape);
  const detail='<details><summary>'+action+'</summary><p>'+body+'</p></details>';
  const parts={
    status:'<div class="mu-num" aria-hidden="true">404</div><pre><code>› route = <b>"NOT_FOUND"</b></code></pre>',
    dock:'<div class="mu-row">'+[action,'Чаты','Фото'].map((name,i)=>'<label><input name="mu-tab" type="radio" '+(i===0?'checked':'')+'><span>'+name+'</span></label>').join('')+'</div>',
    theme:'<label class="mu-toggle"><input type="checkbox" role="switch"> '+action+'</label>',
    notice:'<details open><summary>'+action+'</summary><p role="status">'+body+'</p></details>',
    transfer:'<label>'+action+'<progress max="100" value="64"></progress></label>',
    album:'<div class="mu-row mu-gallery">'+[1,2,3].map(i=>'<label><input type="radio" name="mu-cover" '+(i===1?'checked':'')+'><span>'+action+' '+i+'</span></label>').join('')+'</div>',
    code:'<details open><summary>'+action+'</summary><pre><code>const theme = {\n  accent: <b>"'+accent+'"</b>,\n  radius: '+radius+'\n}</code></pre></details>',
    details:detail
  };
  const html='<section class="mu-card mu-'+kind+'">\n'+
    (kind==='status'?parts.status+'\n':'')+'<h2>'+title+'</h2>\n'+
    (['details','notice'].includes(kind)?'':'<p>'+body+'</p>\n')+
    (kind==='status'?'<a href="/">'+action+'</a>':parts[kind])+'\n</section>';
  const css=`.mu-card {
  --mu-accent: `+accent+`; --mu-ink: `+ink(accent)+`;
  color: #172339; background: #fff; padding: clamp(16px,4vw,32px);
  border-radius: `+radius+`px; box-sizing: border-box;
  width: min(100%,460px); margin: auto; overflow-wrap: anywhere;
  font: 15px/1.5 system-ui,sans-serif; box-shadow: 0 10px 35px #18336719;
}
.mu-card h2 { font: 750 23px/1.2 system-ui; letter-spacing: -.04em; margin: 0 0 10px }
.mu-card p { opacity: .8; margin: 8px 0 18px }
.mu-card pre { text-align:left; padding: 16px; margin: 12px 0 20px; background:#17191d; color:#b4d8ff; border-radius:14px; white-space:pre-wrap }
.mu-card code b { color:#6defba }
.mu-card summary { cursor:pointer; padding: 10px 0; border-bottom: 1px solid #8899aa50 }
.mu-card progress { display:block; width:100%; accent-color:var(--mu-accent) }
.mu-card input { accent-color:var(--mu-accent) }
.mu-status { text-align:center }
.mu-num { font:900 56px system-ui; letter-spacing:-.05em; text-shadow:0 -7px #19326014 }
.mu-row { display:flex; flex-wrap:wrap; gap:8px }
.mu-row label { position:relative; flex:1 1 70px; display:grid; min-width:0 }
.mu-row input { position:absolute; opacity:0; inset:0; width:100%; height:100%; margin:0; cursor:pointer; z-index:1 }
.mu-row span,.mu-card a { display:block; text-align:center; padding:12px 8px; color:#1c3554; background:#ecf1fa; border-radius:14px; text-decoration:none }
.mu-row input:checked+span,.mu-card a { color:var(--mu-ink); background:var(--mu-accent) }
.mu-row input:focus-visible+span { outline:3px solid currentColor; outline-offset:3px }
.mu-gallery span { padding-top:70px; background-image:linear-gradient(135deg,#5284ea80,transparent) }
.mu-gallery label:nth-child(2) span { background-image:linear-gradient(35deg,#f4a74390,transparent) }
.mu-toggle { cursor:pointer; display:flex; align-items:center; gap:8px }
.mu-toggle input { width:24px; height:24px }
.mu-theme:has(input:checked) { color:#fff; background:#202738 }
@keyframes mu-reveal { from { opacity:0; transform:translateY(6px) } }
@media(prefers-reduced-motion:no-preference){
  .mu-card,.mu-card pre { animation:mu-reveal .27s ease-out }
  .mu-gallery span,.mu-theme { transition:transform .2s,background-color .2s,color .2s }
  .mu-gallery label:hover span { transform:perspective(500px) rotateY(-10deg) translateY(-4px) }
}`;
  return {css,html,source:'<style>\n'+css+'\n</style>\n'+html};
}

const control=(key,text,id)=>'<button data-do="'+key+'"'+(id==null?'':' data-id="'+id+'"')+'>'+escape(text)+'</button>';
async function generate(v,a){
  await a.keyLoadPromise;
  const profile=await a.profiles.choose('Создать макет · выберите модель');
  if(!profile)return;
  const brief=await v.window.showInputBox({title:'Опишите компонент',prompt:'Например, экран ошибки на русском с индиго и мягкими углами. Файлы не передаются.'});
  if(!brief?.trim())return;
  const text='Return one JSON object for a UI preview. No markdown or code. Schema {"kind":"'+presets.map(p=>p[0]).join('|')+'","title":"heading","body":"short description","action":"button label","accent":"#245bea","radius":18}. Choose one kind. Hex RGB color, radius integer 0–36, each text under 100 characters. Use the user language.\n'+brief;
  const result=await ask(v,a,[profile],text,'Создать макет',{limit:512,preview:true});
  if(!result)return;
  if(!result[0].ok)throw Error(result[0].text);
  return parse(result[0].text);
}
function register(v,ctx,view,a){
  let design=defaults(0);
  const agentic=()=>registry.open(v,a,view);
  const palette=async()=>{
    const commands=[['gitBash','Открыть Git Bash'],['gitBashCommands','Git Bash · вставить команду Git'],['studio','Компоненты Mango UI'],['builder','Конструктор, скриншот и приложение'],['projectDiff','Изменения проекта'],['repairBuild','Исправить сборку'],['hex','Открыть двоичный файл'],['agentic','Поиск Agentic UI'],['ai','Центр ИИ и сравнение моделей'],['catalog','Расширения'],['database','Базы данных'],['docker','Docker'],['kubernetes','Kubernetes'],['autocomplete','Автодополнение']];
    const selected=await v.window.showQuickPick(commands.map(([id,label])=>({id,label,description:'Mango'})),{title:'Mango · быстрые команды',matchOnDescription:true});
    if(selected)return v.commands.executeCommand('mango.tools.'+selected.id);
  };
  function studio(){
    const current=component(design);
    const preview=current.html.replace('<a href="/">','<a aria-disabled="true">');
    const html='<div class="controls">'+control('builder','Конструктор · скриншот · приложение')+control('design','Создать с ИИ')+control('agentic','Agentic UI')+control('palette','Команды')+'</div>'+
      '<div class="studio"><aside>'+presets.map(([key,name],i)=>'<button aria-pressed="'+(key===design.kind)+'" data-do="preview" data-id="'+i+'">'+name+'</button>').join('')+'</aside>'+
      '<main><div class="mu-preview">'+preview+'</div><h2>HTML и CSS</h2><div class="controls">'+control('copy','Скопировать')+control('editor','Открыть в редакторе')+'</div>'+
      '<pre class="mu-source"><code>'+escape(current.source)+'</code></pre></main></div>';
    view.show('studio','Mango UI','Интерактивные примеры. При экспорте подключите данные и адреса своего приложения.',[],html,async(action,id)=>{
      if(action==='builder')return v.commands.executeCommand('mango.tools.builder');
      if(action==='palette')return palette();
      if(action==='agentic')return agentic();
      if(action==='copy'){await v.env.clipboard.writeText(current.source);return v.window.showInformationMessage('HTML и CSS скопированы');}
      if(action==='editor')return v.window.showTextDocument(await v.workspace.openTextDocument({language:'html',content:current.source}));
      if(action==='preview'&&Number.isInteger(id)&&presets[id])design=defaults(id);
      else if(action==='design'){const next=await generate(v,a);if(!next)return;design=next;}
      else return;
      studio();
    },current.css+`
      .studio{display:grid;grid-template-columns:minmax(148px,20%) minmax(0,1fr);gap:20px;margin-top:24px}
      .studio aside{display:flex;flex-direction:column;gap:6px}
      .studio aside button{text-align:left}
      .studio [aria-pressed=true]{color:var(--vscode-button-foreground,#fff);background:var(--vscode-button-background,#b75915)}
      .mu-preview{background:radial-gradient(#93a7c850 1px,transparent 1px) 0 0/14px 14px,#ebf1fb;padding:clamp(10px,4vw,44px);border-radius:18px}
      .mu-preview a{pointer-events:none}
      .mu-source{max-height:320px;overflow:auto;background:#17191d;color:#c2deff;border-radius:16px;padding:20px}
      @media(prefers-reduced-motion:no-preference){.mu-source{animation:mu-reveal .32s ease-out}}
      @media(max-width:700px){.studio{grid-template-columns:1fr}.studio aside{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}}
    `);
  }
  return {studio,agentic,palette};
}
module.exports={register,presets,defaults,component,parse};

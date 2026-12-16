'use strict';
// One local implementation for the webview and unit tests. No screenshot leaves the webview.
const MangoLayout = (() => {
  const labels = {heading:'Заголовок', text:'Текст', button:'Кнопка', field:'Поле ввода', card:'Карточка', badge:'Метка', check:'Флажок', progress:'Прогресс'};
  const motion = {none:'Без анимации', fade:'Проявление', rise:'Снизу', slide:'Слева', spring:'Пружина', flip:'Поворот', pulse:'Пульс', float:'Парение'};
  const css = `
.mu-board{position:relative;isolation:isolate;container-type:inline-size;width:100%;margin:auto;overflow:hidden;font:16px system-ui}
.mu-part{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:.4em;overflow:hidden;border:none;margin:0;padding:0 1%;font:500 clamp(10px,2.3cqw,28px)/1.15 system-ui;overflow-wrap:anywhere}
.mu-part:is(h1,p){justify-content:start;padding:0}
.mu-part:is(h1,button){font-weight:700}
.mu-part:is(h1){font-size:clamp(14px,4.8cqw,60px);letter-spacing:-.035em}
.mu-part input{max-width:100%;accent-color:currentColor}
.mu-part progress{width:100%;accent-color:currentColor}
.mu-part::placeholder{color:currentColor;opacity:.8}
@media(prefers-reduced-motion:no-preference){
.mu-part{animation-duration:.65s;animation-timing-function:ease-out}
.mu-part.fade{animation-name:mu-fade}
.mu-part.rise{animation-name:mu-rise}
.mu-part.slide{animation-name:mu-slide}
.mu-part.spring{animation-name:mu-spring}
.mu-part.flip{animation-name:mu-flip}
.mu-part.pulse{animation:mu-pulse 1.6s ease-in-out infinite alternate}
.mu-part.float{animation:mu-float 2s ease-in-out infinite alternate}
@keyframes mu-fade{from{opacity:0}}
@keyframes mu-rise{from{opacity:0;transform:translateY(40%)}}
@keyframes mu-slide{from{opacity:0;transform:translateX(-35%)}}
@keyframes mu-spring{0%{transform:scale(.7)}65%{transform:scale(1.045)}}
@keyframes mu-flip{from{opacity:0;transform:perspective(700px) rotateX(80deg)}}
@keyframes mu-pulse{to{transform:scale(.96);filter:brightness(1.16)}}
@keyframes mu-float{to{transform:translateY(-6%)}}
}`;
  const clamp = (n,min,max) => Math.min(max,Math.max(min,Math.round(Number(n)||0)));
  const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const color = s => typeof s==='string' && /^#[a-f0-9]{6}$/i.test(s) ? s : '#ffffff';
  function ink(bg){
    const [r,g,b]=color(bg).slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b>.179?'#000000':'#ffffff';
  }
  // Positions are percentages in tenths so the design scales with the container.
  function part(kind,x,y,w,h,bg,text=labels[kind],animation='none',radius=12){
    if(!Object.hasOwn(labels,kind)||!Object.hasOwn(motion,animation))throw Error('Неизвестный элемент');
    w=clamp(w,15,1000);h=clamp(h,10,1000);
    return {kind,x:clamp(x,0,1000-w),y:clamp(y,0,1000-h),w,h,bg:color(bg),text:String(text).slice(0,140),animation,radius:clamp(radius,0,100)};
  }
  function markup(p){
    const {kind,x,y,w,h,bg,text,animation,radius}=part(p.kind,p.x,p.y,p.w,p.h,p.bg,p.text,p.animation,p.radius);
    const style=`left:${x/10}%;top:${y/10}%;width:${w/10}%;height:${h/10}%;background:${bg};color:${ink(bg)};border-radius:${radius}px`;
    const attr=`class="mu-part ${animation}" style="${style}"`, title=esc(text);
    if(kind==='field')return `<input ${attr} placeholder="${title}" aria-label="${title}">`;
    if(kind==='check')return `<label ${attr}><input type="checkbox">${title}</label>`;
    if(kind==='progress')return `<div ${attr}>${title}<progress aria-label="${title}" value="64" max="100"></progress></div>`;
    const tag={heading:'h1',text:'p',button:'button',card:'section',badge:'span'}[kind];
    return `<${tag} ${attr}>${title}</${tag}>`;
  }
  function page(title,styles,body){
    return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${styles}</style></head>
<body>${body}</body></html>`;
  }
  function layoutSource({bg,width,height,parts}){
    return page(parts.find(p=>p.kind==='heading')?.text||'Макет', 'body{margin:0}'+css,
      `<main class="mu-board" style="max-width:${clamp(width,1,8192)}px;aspect-ratio:${clamp(width,1,8192)}/${clamp(height,1,8192)};background:${color(bg)}">\n${parts.map(markup).join('\n')}\n</main>`);
  }
  function sample(){
    return {width:780,height:500,bg:'#eef3fc',parts:[
      part('badge',75,95,215,84,'#d2e6fc','НОВОЕ','slide',50),
      part('heading',75,225,850,124,'#eef3fc','Моя коллекция','rise',0),
      part('text',75,358,820,88,'#eef3fc','Сохраните идею для следующего проекта.','fade',0),
      part('field',75,520,850,115,'#ffffff','Название'),
      part('button',75,705,400,126,'#3159cc','Добавить','spring')
    ]};
  }
  // Sampled image, at most 320 × 320. Find foreground regions against the
  // dominant flat background. Join short horizontal gaps within text runs.
  function trace({data,width,height}){
    const n=width*height;
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||Math.max(width,height)>320||data.length!==4*n)throw Error('Неподходящий размер изображения');
    const counts=new Map(),rgb=new Uint32Array(n),mask=new Uint8Array(n);
    let peak=0,background=0;
    for(let i=0;i<n;i++){
      const c=(data[i*4]<<16)|(data[i*4+1]<<8)|data[i*4+2];
      rgb[i]=c;
      const count=(counts.get(c)||0)+1;counts.set(c,count);
      if(count>peak){peak=count;background=c;}
    }
    const hex=c=>'#'+c.toString(16).padStart(6,'0');
    const delta=(a,b)=>Math.max(...[0,8,16].map(k=>Math.abs(((a>>k)&255)-((b>>k)&255))));
    const bg=hex(background);
    let end=-20;
    for(let i=0;i<n;i++){
      if(i%width===0)end=-20;
      if(delta(rgb[i],background)<14)continue;
      if(i-end<=Math.max(2,Math.round(width/50)))mask.fill(1,end,i);
      mask[i]=1;end=i;
    }
    const regions=[],queue=new Uint32Array(n);
    for(let i=0;i<n;i++){
      if(!mask[i])continue;
      let left=width,right=0,top=height,bottom=0,start=0,size=1;
      queue[0]=i;mask[i]=0;
      while(start<size){
        const pos=queue[start++],x=pos%width,y=Math.floor(pos/width);
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
        for(const p of [pos-width,pos+width,x>0?pos-1:-1,x<width-1?pos+1:-1]){
          if(mask[p]){mask[p]=0;queue[size++]=p;}
        }
      }
      const w=right-left+1,h=bottom-top+1;
      if(w<width*.03||h<2||size<Math.max(5,n*.00035))continue;
      const filled=size/(w*h)>.72;
      const kind=filled?(h>height*.16?'card':w>width*.55?'field':'button'):(h>height*.06?'heading':'text');
      let fill=background;
      if(filled){
        const histogram=new Map();let best=0;
        for(let j=0;j<size;j++){
          const c=rgb[queue[j]],count=(histogram.get(c)||0)+1;
          histogram.set(c,count);if(c!==background&&count>best){best=count;fill=c;}
        }
      }
      regions.push({size,block:part(kind,1000*left/width,1000*top/height,1000*w/width,1000*h/height,hex(fill),labels[kind],'none',filled?8:0)});
    }
    const parts=regions.sort((a,b)=>b.size-a.size).slice(0,40).map(r=>r.block).sort((a,b)=>a.y-b.y||a.x-b.x);
    return {width,height,bg,parts};
  }

  // This fixed callback powers both the preview and the exported standalone app.
  function startApp(root){
    const form=root.querySelector('form'),input=root.querySelector('input'),list=root.querySelector('ul'),output=root.querySelector('output');
    if(!form){
      let count=0;
      for(const button of root.querySelectorAll('button'))button.onclick=()=>{count=button.value?count+Number(button.value):0;output.textContent=count;};
      return;
    }
    const tasks=root.dataset.kind==='tasks';
    const update=()=>{output.textContent=tasks?'Готово '+list.querySelectorAll(':checked').length+' из '+list.children.length:'Записей '+list.children.length;};
    form.onsubmit=e=>{
      e.preventDefault();
      const value=input.value.trim();if(!value)return;
      const item=document.createElement('li'),label=document.createElement('label'),remove=document.createElement('button');
      if(tasks){
        const box=document.createElement('input');box.type='checkbox';box.onchange=update;label.append(box);
      }
      label.append(value);remove.textContent='Удалить';remove.onclick=()=>{item.remove();update();};
      item.append(label,remove);list.prepend(item);input.value='';input.focus();update();
    };
    update();
  }
  function application(description){
    const brief=String(description).trim().slice(0,500);
    const kind=/сч[её]тчик|counter|tally/i.test(brief)?'counter':/замет|запис|notes?|дневник/i.test(brief)?'notes':/задач|список|списка|покуп|todo|to-do|чек-?лист|tasks?|list/i.test(brief)?'tasks':null;
    if(!kind)throw Error('Локально доступны задачи, заметки и счётчик. Опишите один из этих вариантов или выберите «Проект с ИИ».');
    const title=brief.match(/[«“"]([^»”"]{1,80})[»”"]/)?.[1]||{counter:'Счётчик',notes:'Заметки',tasks:'Мои задачи'}[kind];
    const dark=/т[её]мн|dark/i.test(brief);
    const accent=brief.match(/#[0-9a-f]{6}\b/i)?.[0]||(/зел[её]н|green/i.test(brief)?'#146a46':/розов|pink/i.test(brief)?'#cf3376':'#365ed0');
    const styles=`.mu-app{font:16px/1.45 system-ui;max-width:620px;margin:4vh auto;padding:clamp(16px,4vw,36px);border-radius:20px;background:${dark?'#192337':'#eef3fc'};color:${dark?'white':'#172339'};overflow-wrap:anywhere}
.mu-app h1{font-size:1.85em;margin:0 0 .6em;letter-spacing:-.04em}
.mu-app ul{padding:0;list-style:none}
.mu-app li,.mu-app form,.mu-app div{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:8px 0}
.mu-app label:has(:checked){text-decoration:line-through;opacity:.65}
.mu-app button,.mu-app input[type=text]{font:inherit;padding:10px 16px;border:0;border-radius:10px}
.mu-app button{background:${accent};color:${ink(accent)};cursor:pointer}
.mu-app input[type=text]{flex:1;min-width:0;color:#172339;background:white}
.mu-app output{display:block;font-weight:bold;margin:10px 0}
.mu-app[data-kind=counter] output{font-size:3em}
.mu-app button:focus-visible{outline:3px solid currentColor;outline-offset:-5px}`;
    const controls=kind==='counter'?'<div><button value="-1">−1</button><button>Сбросить</button><button value="1">+1</button></div>':
      '<form><input type="text" required maxlength="280" aria-label="Новая запись" placeholder="Новая запись"><button>Добавить</button></form><ul></ul>';
    const body=`<main class="mu-app" data-kind="${kind}"><h1>${esc(title)}</h1><output aria-live="polite">0</output>${controls}</main>`;
    const source=page(title,styles,body+'\n<script>('+startApp.toString()+')(document.querySelector(".mu-app"))<'+ '/script>');
    return {kind,styles,body,source};
  }
  return {labels,motion,css,part,markup,layoutSource,sample,trace,startApp,application};
})();
if(typeof module!=='undefined')module.exports=MangoLayout;

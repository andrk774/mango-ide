(()=>{'use strict';
const api=acquireVsCodeApi(),$=id=>document.getElementById(id);
const send=(action,data={})=>{$('status').textContent='Выполняется…';api.postMessage({action,...data});};
document.querySelectorAll('[data-dev]').forEach(b=>b.addEventListener('click',()=>send('developer',{id:b.dataset.dev})));
document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>send(b.dataset.action)));
$('ai-plan').addEventListener('click',()=>send('aiPlan',{title:$('title').value}));
$('search').addEventListener('submit',e=>{e.preventDefault();send('search',{query:$('query').value});});
$('plan').addEventListener('submit',e=>{e.preventDefault();send('createPlan',{...Object.fromEntries(['title','steps','files','checks','criteria'].map(k=>[k,$(k).value])),requireCheck:$('require-check').checked,dependencies:[...$('depends').selectedOptions].map(x=>x.value)});});
function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
function button(text,action,data){const b=node('button',text);b.type='button';b.addEventListener('click',()=>send(action,data));return b;}
function pager(container,items,total,offset,onPage){
 const row=node('div','');row.className='pager';
 if(!total){row.textContent='Совпадений нет';container.append(row);return;}
 row.append(node('span',(offset+1)+'–'+Math.min(total,offset+items)+' из '+total));
 if(total>items){
  for(const [label,step] of [['Назад',-items],['Далее',items]]){
   const b=node('button',label);b.type='button';b.disabled=offset+step<0||offset+step>=total;
   b.addEventListener('click',()=>onPage(offset+step));row.append(b);
  }
 }
 container.append(row);
}
function renderFiles(files){
 const host=node('div','');
 function draw(start){
  host.replaceChildren();
  if(files.length>50)pager(host,50,files.length,start,draw);
  for(const file of files.slice(start,start+50)){
   const row=node('div','');row.className='file';
   row.append(button(file.path+':'+file.line,'openFile',{path:file.path,line:file.line}),node('span',file.detail||''));host.append(row);
  }
 }
 draw(0);return host;
}
function renderGraph(graph){
 const box=node('div',''),filter=document.createElement('input'),surface=node('div','');box.className='graph';filter.placeholder='Найти компонент';filter.setAttribute('aria-label','Фильтр карты');box.append(filter,surface);
 function draw(offset=0){
  const query=filter.value.toLowerCase(),all=graph.nodes.filter(n=>n.path.toLowerCase().includes(query)),nodes=all.slice(offset,offset+48);surface.replaceChildren();
  surface.append(node('p',`Показано ${nodes.length} из ${all.length} компонентов. Связи — статические импорты.`));
  pager(surface,48,all.length,offset,draw);
  const grid=node('div','');grid.className='graph-grid';
  for(const item of nodes){const cell=node('article','');cell.className='graph-node'+(item.impacted?' impacted':'');const pick=button(item.path,'impact',{path:item.path});pick.setAttribute('aria-pressed',String(graph.selected===item.path));cell.append(pick,node('p',`${item.symbols} объявлений · ${item.routes} API${item.dirty?' · несохранённые изменения':''}`));
   const outgoing=graph.edges.filter(e=>e.from===item.path),incoming=graph.edges.filter(e=>e.to===item.path);cell.append(node('p','Использует: '+(outgoing.map(e=>e.to).join(', ')||'нет найденных связей')),node('p','Используется: '+(incoming.map(e=>e.from).join(', ')||'нет найденных связей')),button('Открыть файл','openFile',{path:item.path,line:1}));grid.append(cell);
  }surface.append(grid);
 }filter.addEventListener('input',()=>draw());draw();return box;
}
window.addEventListener('message',({data:d})=>{
 if(d.type==='error'){$('status').textContent=d.message;return;}if(d.type!=='state')return;
 $('status').textContent=d.running?'ИИ выполняет задачу. Локальные результаты доступны ниже.':'Готово';$('project').textContent=d.root||'Откройте доверенную папку проекта';
 if(d.report){$('report').replaceChildren(node('h2',d.report.title),node('pre',d.report.text||''));if(d.report.graph)$('report').append(renderGraph(d.report.graph));if(d.report.files?.length)$('report').append(renderFiles(d.report.files));}
 const selected=new Set([...$('depends').selectedOptions].map(x=>x.value));$('depends').replaceChildren();for(const p of d.plans||[]){const o=node('option',p.title);o.value=p.id;o.selected=selected.has(p.id);$('depends').append(o);}
 $('plans').replaceChildren();for(const plan of d.plans||[]){
  const article=node('article','');article.append(node('h3',plan.title),node('p',({ready:'Готов к запуску',blocked:'Ожидает зависимости',completed:'Результат принят'})[plan.queueState]||'Запланировано'));
  if(plan.blockedBy?.length)article.append(node('p','Ожидаются: '+plan.blockedBy.map(id=>d.plans.find(p=>p.id===id)?.title||id).join(', ')));
  plan.steps.forEach((step,index)=>{const label=node('label',step.text),select=document.createElement('select');for(const [value,text] of [['todo','Запланировано'],['doing','В работе'],['done','Отмечено выполненным']]){const o=node('option',text);o.value=value;select.append(o);}select.value=step.status;select.addEventListener('change',()=>send('step',{id:plan.id,index,status:select.value}));label.append(select);article.append(label);});
  if(plan.checkpoint)article.append(node('p','Checkpoint: этап '+(plan.checkpoint.step+1)+' · '+plan.checkpoint.time));
  for(const criterion of plan.acceptance||[]){const row=node('div','');row.className='criterion';row.append(node('span',criterion.text),node('strong',({pending:'Не подтверждено',verified:'Проверка пройдена',confirmed:'Подтверждено пользователем',stale:'Файлы изменились',failed:'Проверка не пройдена'})[criterion.status]));if(criterion.type==='manual')row.append(button('Подтвердить результат','criteriaConfirm',{id:plan.id,criterion:criterion.id}));article.append(row);}
  const controls=node('div','');controls.className='row';const run=button('Продолжить с ИИ','resumePlan',{id:plan.id});run.disabled=d.running||['blocked','completed'].includes(plan.queueState);const complete=button('Принять результат','planComplete',{id:plan.id});complete.disabled=['blocked','completed'].includes(plan.queueState);controls.append(run,button('Критерии','criteriaEdit',{id:plan.id}),button('Проверить','planCheck',{id:plan.id}),button('Зафиксировать этап','planCheckpoint',{id:plan.id}),complete,button('Выше','movePlan',{id:plan.id,direction:-1}),button('Ниже','movePlan',{id:plan.id,direction:1}),button('Удалить план','deletePlan',{id:plan.id}));article.append(controls);$('plans').append(article);
 }
 $('history').replaceChildren();if(!d.history?.length)$('history').append(node('p','Сохранённых сеансов пока нет.'));for(const item of [...(d.history||[])].reverse()){const row=node('article','');row.append(node('h3',item.title),node('p',item.time+' · '+item.status),button('Открыть переписку','resumeHistory',{id:item.id}));$('history').append(row);}
});send('refresh');
})();

/* Mango effects · SocialNet Web */
;(()=>{
"use strict";
const choices={"heart": "classic spark glow bubbles", "bookmark": "classic spark glow bubbles", "page_loader": "ring bar wave dots", "download": "ring bar wave dots", "carousel": "slide coverflow fade", "cart": "fly pulse", "cursor_style": "glow spark bubbles ribbons", "messages": "lift pop fade", "receipts": "draw glow pop", "notifications": "swing pop glow", "friends": "pop lift glow", "subscriptions": "glow pop lift", "stories": "zoom slide fade", "music": "slide spin fade", "comments": "lift fade pop", "navigation": "glow slide pop", "gifts": "swing lift pop", "coins": "spin pop glow", "search": "scan zoom swing"};
const icons = {
    messages: "M21 3 14 21l-4-7-7-4L21 3Zm0 0L10 14",
    receipts: "m2 12 4 4 9-10m-5 8 3 3 9-10",
    notifications: "M5 10a7 7 0 1 1 14 0q0 4 2 7H3q2-3 2-7Zm5 10q2 2 4 0M12 2v1",
    friends: "M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20a7 6 0 0 1 14 0m3-12v6m-3-3h6",
    subscriptions: "M3 5q0-2 2-2h14q2 0 2 2v15l-9-4-9 4ZM8 9l3 3 5-5",
    stories: "M12 2a10 10 0 1 1-9 14M2 12q0-2 1-4m2-3 3-2m2 5 6 4-6 4Z",
    music: "M10 17V6l11-3v12M10 9l11-3M10 17a4 3 0 1 1-8 0 4 3 0 1 1 8 0Zm11-2a4 3 0 1 1-8 0 4 3 0 1 1 8 0Z",
    comments: "M4 20l1-5a8 8 0 0 1-2-5C3 0 21 0 21 10q0 9-12 8ZM8 9h8m-8 4h5",
    navigation: "M3 4h7v6H3Zm11 0h7v6h-7ZM3 14h7v6H3Zm11 0h7v6h-7Z",
    gifts: "M2 8h20v4H2Zm2 4v9h16v-9M12 8v13m0-13C6 8 4 6 5 4s5-3 7 4Zm0 0c6 0 8-2 7-4s-5-3-7 4Z",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
    coins: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-10-6 4 6-4 6-4-6Z"
};
const frames = {
    scan: [{ transform: "none" }, { transform: "translate(-16%,6%) rotate(48deg)", offset: .28 },
        { transform: "translate(14%,-8%) rotate(-32deg)", offset: .72 }, { transform: "none" }],
    lift: [{ opacity: .35, transform: "translateY(13px)" }, { transform: "translateY(-1px)", opacity: 1, offset: .78 }, { transform: "none" }],
    slide: [{ opacity: .2, transform: "translateX(18px)" }, { opacity: 1, transform: "none" }],
    fade: [{ opacity: 0 }, { opacity: 1 }],
    zoom: [{ opacity: .4, transform: "scale(.88)" }, { opacity: 1, transform: "none" }],
    pop: [{ transform: "scale(.87)" }, { transform: "scale(1.07)", offset: .55 }, { transform: "none" }],
    swing: [0, -19, 15, -8, 4, 0].map(n => ({ transform: "rotate(" + n + "deg)", transformOrigin: "50% 20%" })),
    glow: [{ filter: "none" }, { filter: "drop-shadow(0 0 5px #00cbbf) brightness(1.25)" }, { filter: "none" }],
    spin: [{ transform: "perspective(450px) rotateY(-90deg)", opacity: .4 }, { transform: "perspective(450px) rotateY(12deg)", offset: .7, opacity: 1 }, { transform: "none" }],
    draw: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }]
};
function paint(ctx, points, now, style) {
    const duration = style === "glow" ? 330 : 510;
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < points.length; ++i) {
        const p = points[i], prev = points[i - 1];
        const age = Math.min(1, Math.max(0, (now - p.time) / duration));
        const light = (1 - age) ** 1.6;
        const hue = 184 + 100 * age;
        if (style === "bubbles") {
            const x = p.x + Math.sin(p.drift) * age * 14, y = p.y - age * 34;
            const r = (2 + Math.abs(p.drift) * .18) * (.6 + age);
            ctx.globalAlpha = 1 - age;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.lineWidth = 1.25;
            ctx.strokeStyle = `hsl(${hue} 90% 63%)`;
            ctx.fillStyle = "rgba(53,202,255,.17)";
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(x - r * .3, y - r * .4, .85, 0, Math.PI * 2);
            ctx.fillStyle = "white";
            ctx.fill();
        }
        else if (style === "spark") {
            const x = p.x + Math.sin(p.drift) * age * 23, y = p.y + age * (p.drift * 1.6 + age * 10);
            const r = (1 + Math.abs(p.drift) * .25) * (1 - age);
            ctx.globalAlpha = 1 - age;
            ctx.beginPath();
            for (let j = 0; j < 8; j++) {
                const a = j * Math.PI / 4 + age * 1.4;
                const radius = j % 2 ? r * .3 : r;
                ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
            }
            ctx.closePath();
            ctx.fillStyle = `hsl(${322 + Math.abs(p.drift) * 4} 100% 68%)`;
            ctx.shadowColor = "#ff438b";
            ctx.shadowBlur = 4;
            ctx.fill();
        }
        else {
            if (prev && Math.hypot(prev.x - p.x, prev.y - p.y) < 160) {
                if (style === "ribbons") {
                    for (let j = 0; j < 3; j++) {
                        const offset = (t) => Math.sin((now - t) * .024 + j * 2.094) * Math.min(10, (now - t) * .07);
                        ctx.beginPath();
                        ctx.moveTo(prev.x, prev.y + offset(prev.time));
                        ctx.lineTo(p.x, p.y + offset(p.time));
                        ctx.strokeStyle = ["#00d8da", "#9373ff", "#ff609c"][j];
                        ctx.globalAlpha = 1 - age;
                        ctx.lineWidth = 1 + light * 1.7;
                        ctx.stroke();
                    }
                }
                else {
                    ctx.beginPath();
                    ctx.moveTo(prev.x, prev.y);
                    ctx.lineTo(p.x, p.y);
                    ctx.strokeStyle = `hsl(${hue} 98% 56%)`;
                    for (const w of [13, 7, 2]) {
                        ctx.globalAlpha = light * (w === 2 ? .95 : w === 7 ? .18 : .07);
                        ctx.lineWidth = w * (.35 + light * .65);
                        ctx.stroke();
                    }
                }
            }
            if (style === "glow" || i === points.length - 1) {
                ctx.globalAlpha = light;
                ctx.fillStyle = `hsl(${hue + 14} 95% 66%)`;
                ctx.beginPath();
                ctx.arc(p.x + Math.sin(p.drift) * age * 13, p.y + p.drift * age, 1.7 * (1 - age), 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    ctx.restore();
}
function previewTrail(canvas, style, animate) {
    const context = canvas.getContext("2d");
    if (!context)
        return;
    const ctx = context;
    const duration = style === "glow" ? 330 : 510;
    const start = performance.now();
    let frame = 0;
    function draw(now) {
        const t = animate ? Math.min(1, (now - start) / 950) : 1;
        const points = [];
        for (let i = 0; i < 32; i++) {
            const x = 12 + 248 * i / 31;
            const y = 39 + Math.sin((i / 31) * Math.PI * 2.8 + t * Math.PI * 2) * 13;
            points.push({ x, y, time: now - duration * (31 - i) / 39, drift: Math.sin(i * 73) * 18 });
        }
        ctx.setTransform(2, 0, 0, 2, 0, 0);
        ctx.clearRect(0, 0, 284, 74);
        paint(ctx, points, now, style);
        const { x, y } = points[31];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 6, y + 16);
        ctx.lineTo(x + 9, y + 9);
        ctx.lineTo(x + 16, y + 6);
        ctx.closePath();
        ctx.fillStyle = "white";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#131d3c";
        ctx.stroke();
        if (t < 1)
            frame = requestAnimationFrame(draw);
    }
    draw(start);
    return () => cancelAnimationFrame(frame);
}
// A small, bounded trail. No animation loop or canvas while the mouse is idle.
function attachTrail(style) {
    const lifetime = style === "glow" ? 330 : 510;
    const canvas = document.createElement("canvas");
    canvas.className = "sn-cursor-trail";
    canvas.dataset.style = style;
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (!context)
        return () => { };
    const ctx = context;
    let frame = 0;
    let left = 0, top = 0, right = 0, bottom = 0;
    const points = [];
    function stop() {
        cancelAnimationFrame(frame);
        frame = 0;
        points.length = 0;
        if (canvas.isConnected) {
            canvas.remove();
            canvas.width = canvas.height = 0;
        }
    }
    function render(now) {
        while (points.length && now - points[0].time >= lifetime)
            points.shift();
        if (!points.length) {
            stop();
            return;
        }
        ctx.clearRect(left, top, right - left, bottom - top);
        left = innerWidth;
        top = innerHeight;
        right = bottom = 0;
        for (const p of points) {
            left = Math.min(left, p.x - 56);
            top = Math.min(top, p.y - 56);
            right = Math.max(right, p.x + 56);
            bottom = Math.max(bottom, p.y + 56);
        }
        paint(ctx, points, now, style);
        frame = requestAnimationFrame(render);
    }
    function move(event) {
        if (event.pointerType !== "mouse" || event.buttons || document.hidden) {
            stop();
            return;
        }
        if (!frame) {
            const scale = Math.min(devicePixelRatio, 1.5, Math.sqrt(4500000 / (innerWidth * innerHeight)));
            canvas.width = Math.ceil(innerWidth * scale);
            canvas.height = Math.ceil(innerHeight * scale);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.lineCap = "round";
            document.body.appendChild(canvas);
            frame = requestAnimationFrame(render);
        }
        const prev = points[points.length - 1];
        if (style === "bubbles" && prev && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 9)
            return;
        if (points.length === 40)
            points.shift();
        points.push({ x: event.clientX, y: event.clientY, time: performance.now(), drift: (Math.random() - .5) * 38 });
    }
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("resize", stop);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("resize", stop);
        window.removeEventListener("blur", stop);
        document.removeEventListener("visibilitychange", stop);
        stop();
    };
}
const titles={page_loader:'Загрузка страниц',download:'Скачивание',navigation:'Разделы меню',search:'Поиск',bookmark:'Избранное',heart:'Лайки',carousel:'Карусель фото',comments:'Комментарии',messages:'Отправка сообщений',stories:'Истории',gifts:'Подарки',notifications:'Уведомления',cursor_style:'След курсора',friends:'Друзья',subscriptions:'Подписки',music:'Музыка',receipts:'Галочки прочтения',coins:'Монеты',cart:'Корзина'};
const label={ring:'Кольцо',bar:'Полоса',wave:'Волна',dots:'Точки',classic:'Прыжок',glow:'Свечение',pop:'Пульс',slide:'Сдвиг',scan:'Следопыт',swing:'Качание',zoom:'Приближение',spark:'Искры',bubbles:'Пузырьки',ribbons:'Ленты',coverflow:'3D-карусель',fade:'Плавная смена',lift:'Подъём',draw:'Прорисовка',spin:'Поворот',fly:'Перелёт',pulse:'Пульс',off:'Без анимации'};
const fallback={page_loader:'M21 12a9 9 0 1 1-9-9',download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',bookmark:'M5 4h14v17l-7-5-7 5Z',carousel:'M3 4h18v16H3ZM3 16l6-6 5 5 3-3 4 4',cursor_style:'M4 3l16 10-7 1-4 7Z',heart:'M12 20C-9 5 8 0 12 7c4-7 21-2 0 13Z'};
const app="ide";
const selectors={
 navigation:'nav a,nav button,[data-view],.rail-item,.tab-button,.nav-link,[data-tab],.nav a,.topbar a,.toolbox summary',
 search:'input[type=search],#query,#chat-search,.search input',
 download:'a[download],a[href*="/content"],a[href*="/zip"],a[href*="/download/"],.av-save,[title^="Скачать"],.download',
 notifications:'.bell,[data-tab=notifications]',bookmark:'.star,#chat-favourite,[data-favorite],.favorite-btn',
 stories:'.stories-entry,.story-card',messages:'#composer [type=submit],.talk-compose button.primary,.message-form [type=submit]',
 gifts:'.gift-card,.gift-item,[data-gift]',comments:'.comment,[data-action=comment],.comments button',heart:'.like-btn,[data-like]',
 carousel:'.av-next,.av-prev,.stage img,.gallery img,.photo-main,.gallery-main img'
};
const fields=["navigation", "page_loader", "search", "cursor_style"];
const motion=matchMedia('(prefers-reduced-motion: reduce)');
const pointer=matchMedia('(any-hover:hover) and (any-pointer:fine)');
const key='mango.effects.'+app+'.v1';
const values={enabled:true,cursor_trail:false};
for(const kind of fields)values[kind]=choices[kind].split(' ')[0];
function apply(data){
 if(!data||typeof data!=='object'||Array.isArray(data))return false;
 let changed=false;
 for(const [kind,value] of Object.entries(data)){
  if(['enabled','cursor_trail'].includes(kind)&&typeof value==='boolean'||fields.includes(kind)&&(choices[kind].split(' ').includes(value)||value==='off'&&kind!=='cursor_style')){
   values[kind]=value;changed=true;
  }
 }
 return changed;
}
try{apply(JSON.parse(localStorage.getItem(key)));}catch{}
let detach,previewStop,layer,dialog,notice,form;
const running=new Set();
const node=(name,cls,text)=>{
 const elem=document.createElement(name);if(cls)elem.className=cls;if(text)elem.textContent=text;
 if(name==='button')elem.type='button';return elem;
};
function mode(kind){
 if(!values.enabled||motion.matches||kind==='cursor_style'&&!values.cursor_trail)return 'off';
 return values[kind]||'off';
}
function refresh(){
 detach?.();previewStop?.();running.forEach(a=>a.cancel());layer?.remove();
 document.documentElement.classList.toggle('mfx-paused',!values.enabled||motion.matches);
 detach=mode('cursor_style')!=='off'&&pointer.matches?attachTrail(values.cursor_style):null;
}
function save(data){
 if(!apply(data))return false;
 refresh();
 try{localStorage.setItem(key,JSON.stringify(values));if(notice)notice.textContent='Сохранено на этом устройстве';}
 catch{if(notice)notice.textContent='Изменения действуют до закрытия страницы';}
 return true;
}
function play(el,kind){
 if(!el?.animate||!el.isConnected)return;
 const style=mode(kind);if(style==='off')return;
 if(kind==='page_loader'||kind==='download'){loader(el,kind);return;}
 const special={classic:frames.pop,bubbles:[{translate:'0 0'},{translate:'0 -6px',filter:'drop-shadow(6px -4px 3px #21b5de)'},{translate:'0 0'}],
  spark:[{scale:1},{scale:1.15,filter:'drop-shadow(0 0 6px #fe8741)'},{scale:1}],
  coverflow:[{transform:'perspective(550px) translateX(25%) rotateY(-43deg) scale(.88)'},{transform:'none'}]};
 const sequence=special[style]||frames[style];if(!sequence)return;
 const a=el.animate(sequence,{id:'mango-'+kind,duration:style==='scan'?800:420,easing:'cubic-bezier(.18,.74,.32,1)'});
 running.add(a);a.oncancel=a.onfinish=()=>running.delete(a);
}
function loader(parent,kind){
 const style=mode(kind);if(style==='off')return;
 const root=node('span','mfx-loader mfx-'+style);root.setAttribute('aria-hidden','true');
 for(let i=0;i<5;i++)root.append(node('i'));
 if(parent?.classList.contains('mfx-preview')){parent.replaceChildren(root);return;}
 layer?.remove();const box=node('div','mfx-transient');box.append(root);document.body.append(box);layer=box;setTimeout(()=>box.remove(),940);
}
function glyph(kind){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',icons[kind]||fallback[kind]||icons.navigation);svg.append(path);return svg;
}
function render(){
 previewStop?.();
 form.replaceChildren();
 const master=node('label','mfx-master'),check=node('input');check.type='checkbox';check.checked=values.enabled;check.setAttribute('role','switch');
 master.append(node('b',null,'Все анимации'),check);form.append(master);
 check.onchange=()=>{save({enabled:check.checked});render();form.querySelector('input').focus();};
 if(!values.enabled){form.append(node('p','','При включении выбранные эффекты вернутся.'));return;}
 if(motion.matches)form.append(node('p','','В системе включено уменьшение движения. Ваш выбор сохранится.'));
 for(const kind of fields){
  const trail=kind==='cursor_style';
  if(trail&&!pointer.matches)continue;
  const row=node('div','mfx-row'),demo=node('button','mfx-preview'),name=node('label',null,titles[kind]),select=node('select');
  demo.setAttribute('aria-label','Посмотреть · '+titles[kind]);
  select.id='mfx-'+kind;name.htmlFor=select.id;
  for(const style of [...choices[kind].split(' '),'off'])select.add(new Option(label[style],style));
  select.value=trail&&!values.cursor_trail?'off':values[kind];
  const canvas=trail?node('canvas'):null;
  if(canvas){canvas.width=568;canvas.height=148;canvas.className='mfx-sample';}
  function preview(replay){
    demo.replaceChildren(glyph(kind));demo.disabled=select.value==='off'||motion.matches;
    if(canvas){previewStop?.();canvas.hidden=demo.disabled;if(!canvas.hidden)previewStop=previewTrail(canvas,values.cursor_style,replay);}
    if(!demo.disabled&&(replay||['download','page_loader'].includes(kind)))play(demo,kind);
  }
  select.onchange=()=>{
   const data=trail?{cursor_trail:select.value!=='off',cursor_style:select.value==='off'?values.cursor_style:select.value}:{[kind]:select.value};
   save(data);preview(true);
  };
  demo.onclick=()=>preview(true);
  row.append(demo,name,select);form.append(row);if(canvas)form.append(canvas);preview(false);
 }
}
function open(){
 if(!dialog){
  dialog=node('dialog','mfx-dialog');dialog.setAttribute('aria-labelledby','mfx-title');
  const head=node('div','mfx-head'),title=node('h2',null,'Анимации'),close=node('button','mfx-close','×');
  title.id='mfx-title';close.setAttribute('aria-label','Закрыть');close.onclick=()=>dialog.close();head.append(title,close);
  form=node('div','mfx-form');notice=node('small','mfx-status','Настройки сохраняются на устройстве');notice.setAttribute('role','status');
  const sync=node('button','mfx-sync','Синхронизация с Mango ID'),fallback=node('details','mfx-copy'),input=node('textarea'),paste=node('button','mfx-sync','Применить');
  input.setAttribute('aria-label','Настройки из Mango ID');input.maxLength=2400;
  paste.onclick=()=>{try{if(!save(JSON.parse(input.value)))throw Error();render();input.value='';fallback.open=false;}catch{notice.textContent='Проверьте скопированные настройки.';}};
  fallback.append(node('summary',null,'Вставить настройки из Mango ID'),input,paste);
  sync.onclick=()=>{
   const challenge=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
   const selected={...values};
   if(!pointer.matches){delete selected.cursor_style;delete selected.cursor_trail;}
   const payload=encodeURIComponent(JSON.stringify({app,challenge,values:selected}));
   const url='https://mangoecosystem.ru/effects#'+payload;
   if(app==='ide'){const link=node('a','', 'Открыть Mango ID');link.href=url;notice.replaceChildren(link);return;}
   const popup=window.open(url,'_blank');
   notice.textContent=popup?'Подтвердите действие в Mango ID':'Разрешите открытие окна Mango ID';
   if(!popup)return;
   function receive(event){
    if(event.origin!=='https://mangoecosystem.ru'||event.source!==popup||event.data?.type!=='mango-effects'||event.data.challenge!==challenge)return;
    if(event.data.values&&save(event.data.values)){render();notice.textContent='Настройки Mango ID применены';}
    else if(event.data.ok)notice.textContent='Сохранено в Mango ID';
    window.removeEventListener('message',receive);
   }
   window.addEventListener('message',receive);setTimeout(()=>window.removeEventListener('message',receive),180000);
  };
  dialog.append(head,form,sync,notice,fallback);
  dialog.onclose=()=>{previewStop?.();form.replaceChildren();};
  document.body.append(dialog);
 }
 render();dialog.showModal();
}
function start(){
 refresh();if(!document.hidden&&document.readyState!=='complete')loader(null,'page_loader');
 document.addEventListener('click',event=>{
  const el=event.target;if(!el?.closest||el.closest('.mfx-dialog'))return;
  if(el.closest('[data-mfx-open]')){event.preventDefault();open();return;}
  const b=el.closest('button,a');
  if(b&&/^Скачать/.test(b.textContent.trim())&&fields.includes('download')){play(b,'download');return;}
  if(b&&b.textContent.trim()==='Подарки'&&app==='web'){play(b,'gifts');return;}
  for(const kind of fields){
   const target=selectors[kind]&&el.closest(selectors[kind]);
   if(target&&kind!=='search'){play(target,kind);break;}
  }
 },true);
 document.addEventListener('focusin',e=>{if(e.target.matches(selectors.search)&&!e.target.closest('.mfx-dialog'))play(e.target,'search');});
 document.addEventListener('load',e=>{if(e.target.matches?.('.stage img,.av-stage img,.gallery-main img'))play(e.target,'carousel');},true);
 document.addEventListener('submit',e=>{if(e.target.matches('#composer,.talk-compose,.message-form'))play(e.target.querySelector('[type=submit]')||e.target,'messages');},true);
 window.addEventListener('storage',e=>{if(e.key===key){try{if(apply(JSON.parse(e.newValue))){refresh();if(dialog?.open)render();}}catch{}}});
 for(const media of [motion,pointer])media.addEventListener('change',()=>{refresh();if(dialog?.open)render();});
}
window.MangoEffects={open,play,mode};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();

})();

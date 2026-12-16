(()=>{
  'use strict';
  const api=acquireVsCodeApi(),nonce=document.currentScript.nonce;
  const M=MangoLayout,$=id=>document.getElementById(id),board=$('board');
  let layout=M.sample(),selected=0,playing=false,app=null,drag=null,reference=null;
  const history=[];
  const say=text=>{$('feedback').textContent=text;};
  const post=(action,text)=>api.postMessage({action,text,nonce});
  function checkpoint(){
    if(history.length>=30)history.shift();
    history.push({layout:structuredClone(layout),selected,reference});
  }
  function edit(){
    playing=false;
    $('play').textContent='Предпросмотр';
    say('Перетащите элемент или измените его координаты в свойствах.');
  }
  function properties(){
    const p=layout.parts[selected];
    $('layer').replaceChildren(...layout.parts.map((s,i)=>new Option((i+1)+'. '+(s.text||M.labels[s.kind]),i)));
    $('layer').value=selected;
    $('settings').disabled=!p;
    $('bg').value=layout.bg;
    if(!p)return;
    for(const k of ['kind','text','animation','radius'])$(k).value=p[k];
    for(const k of ['x','y','w','h'])$(k).value=p[k]/10;
    $('fill').value=p.bg;
    $('up').disabled=selected===layout.parts.length-1;
  }
  function draw(){
    $('undo').disabled=!history.length;
    $('surface').style.maxWidth=layout.width+'px';
    board.style.aspectRatio=layout.width+'/'+layout.height;
    board.style.background=layout.bg;
    board.classList.toggle('live',playing);
    board.innerHTML=layout.parts.map(M.markup).join('');
    if(!playing){
      for(const element of board.querySelectorAll('button,input'))element.tabIndex=-1;
      board.children[selected]?.classList.add('chosen');
    }
    properties();
    $('source').textContent=M.layoutSource(layout);
  }
  $('board-style').textContent=M.css;
  for(const [kind,name] of Object.entries(M.labels)){
    $('kind').add(new Option(name,kind));
    const button=document.createElement('button');
    button.textContent='+ '+name;
    button.onclick=()=>{
      if(layout.parts.length>=60)return say('На холсте уже 60 элементов.');
      checkpoint();edit();
      selected=layout.parts.length;
      const bg=['heading','text'].includes(kind)?layout.bg:kind==='button'?'#3159cc':'#ffffff';
      layout.parts.push(M.part(kind,70,80+selected%7*115,460,108,bg));draw();
    };
    $('shelf').append(button);
  }
  for(const [key,name] of Object.entries(M.motion))$('animation').add(new Option(name,key));
  $('settings').onchange=()=>{
    if(!layout.parts[selected])return;
    checkpoint();edit();
    const [x,y,w,h]=['x','y','w','h'].map(k=>Number($(k).value)*10);
    layout.parts[selected]=M.part($('kind').value,x,y,w,h,$('fill').value,$('text').value,$('animation').value,$('radius').value);
    draw();
  };
  $('bg').onchange=()=>{checkpoint();edit();layout.bg=$('bg').value;draw();};
  $('delete').onclick=()=>{checkpoint();edit();layout.parts.splice(selected,1);selected=Math.max(0,selected-1);draw();};
  $('up').onclick=()=>{checkpoint();edit();const [p]=layout.parts.splice(selected,1);layout.parts.splice(++selected,0,p);draw();};
  $('layer').onchange=()=>{edit();selected=Number($('layer').value);draw();};
  $('play').onclick=()=>{
    if(playing)edit();
    else{playing=true;$('play').textContent='К редактированию';say('Предпросмотр анимаций и полей. Для перемещения вернитесь к редактированию.');}
    draw();
  };
  board.onpointerdown=e=>{
    if(playing||drag||e.button!==0)return;
    const target=e.target.closest('.mu-part');if(!target)return;
    e.preventDefault();board.setPointerCapture(e.pointerId);
    selected=Array.from(board.children).indexOf(target);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,origin:{...layout.parts[selected]}};
    draw();
  };
  board.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved&&Math.abs(dx)+Math.abs(dy)<2)return;
    if(!drag.moved){checkpoint();drag.moved=true;}
    const p=drag.origin;
    layout.parts[selected]=M.part(p.kind,p.x+1000*dx/board.clientWidth,p.y+1000*dy/board.clientHeight,p.w,p.h,p.bg,p.text,p.animation,p.radius);
    draw();
  };
  board.onlostpointercapture=()=>{drag=null;};
  function updateReference(){
    const el=$('reference');
    el.hidden=$('overlay').hidden=!reference;
    el.width=reference?.width||1;el.height=reference?.height||1;
    if(reference)el.getContext('2d').putImageData(reference,0,0);
    $('blend').value=0;el.style.opacity='0';
  }
  $('undo').onclick=()=>{
    if(!history.length)return;
    ({layout,selected,reference}=history.pop());
    updateReference();edit();draw();
  };
  $('blend').oninput=()=>{$('reference').style.opacity=$('blend').value/100;};
  $('import').onclick=()=>$('file').click();
  $('file').onchange=async()=>{
    const file=$('file').files[0];$('file').value='';if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)return say('Выберите PNG, JPEG или WebP до 8 МБ.');
    $('import').disabled=true;
    let bitmap;
    try{
      bitmap=await createImageBitmap(file);
      const {width,height}=bitmap;
      if(Math.max(width,height)>8192||width*height>20000000)throw Error('Размер');
      const scale=Math.min(1,320/Math.max(width,height)),canvas=document.createElement('canvas');
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
      const next=M.trace(pixels);
      if(!next.parts.length)return say('Не удалось выделить блоки. Предыдущий макет сохранён.');
      checkpoint();edit();
      layout={...next,width,height};selected=0;reference=pixels;
      updateReference();draw();
      say('Выделено блоков — '+layout.parts.length+'. Сравните с оригиналом ползунком и замените подписи.');
    }catch{say('Не удалось открыть изображение. Пределы — 8192 пикселя на сторону и 20 Мп.');}
    finally{bitmap?.close();$('import').disabled=false;}
  };
  function build(){
    try{
      app=M.application($('brief').value);
      $('app-style').textContent=app.styles;
      $('result').innerHTML=app.body;
      M.startApp($('result').firstElementChild);
      $('source').textContent=app.source;
      $('export').disabled=false;say('Проверьте приложение в предпросмотре и откройте его HTML в редакторе.');
    }catch(e){say(e.message);}
  }
  $('make').onclick=build;
  $('brief').oninput=()=>{app=null;$('export').disabled=true;$('result').replaceChildren();$('source').textContent='';say('Соберите приложение после изменения описания.');};
  for(const action of ['project','draft'])$(action).onclick=()=>{
    const brief=$('brief').value.trim();
    if(brief)post(action,brief);else say('Введите описание приложения.');
  };
  function tab(isApp){
    $('application').hidden=!isApp;$('design').hidden=isApp;
    $('app-tab').setAttribute('aria-pressed',String(isApp));$('canvas-tab').setAttribute('aria-pressed',String(!isApp));
    $('export').disabled=isApp&&!app;
    if(!isApp){edit();draw();}
    else if(!app){$('source').textContent='';build();}
    else{$('source').textContent=app.source;say('Локальный предпросмотр приложения.');}
  }
  $('canvas-tab').onclick=()=>tab(false);$('app-tab').onclick=()=>tab(true);
  $('export').onclick=()=>post('export',$('source').textContent);
  tab(false);
})();

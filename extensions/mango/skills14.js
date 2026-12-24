/* Shared, dependency-free skill selection and text tools. No eval or shell. */
(function(root, make) {
  if(typeof module==='object'&&module.exports)module.exports=make();
  else root.MangoSkills=make();
})(globalThis, function(){
  'use strict';
  const clean=s=>String(s||'').trim().toLowerCase().replaceAll('ё','е');
  function resolve(rows,choice,prompt){
    if(choice==='off')return null;
    if(choice&&choice!=='auto')return rows.find(s=>s.id===choice)||null;
    const text=clean(prompt).slice(0,8000).split(/[\n:]/,1)[0];
    let best=null,score=0;
    for(const item of rows){
      if(item.external)continue;
      for(const term of [item.name,...(item.terms||[])]){
        const word=clean(term);
        if(!word||!text.includes(word))continue;
        if(/^[a-z0-9]+$/.test(word)&&!new RegExp('(?:^|[^a-z0-9])'+word+'(?:$|[^a-z0-9])').test(text))continue;
        if(word==='код'&&!/(?:^|[^а-я])код(?:а|ом|у|е|ы)?(?:$|[^а-я])/.test(text))continue;
        const weight=word.length+(item.tool?40:0);
        if(weight>score){best=item;score=weight;}
      }
    }
    return best;
  }
  function csv(text){
    const header=text.split('\n')[0],separator=header.includes(';')?';':header.includes('\t')?'\t':',';
    const rows=[];let row=[],value='',quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){
        if(quoted&&text[i+1]==='"'){value+='"';i++;}
        else quoted=!quoted;
      }else if(!quoted&&c===separator){row.push(value);value='';}
      else if(!quoted&&c==='\n'){row.push(value);rows.push(row);row=[];value='';}
      else value+=c;
    }
    if(quoted)throw Error('Незакрытая кавычка в CSV');
    row.push(value);rows.push(row);
    const fields=rows.shift();
    return 'Строк данных — '+rows.length+'\nСтолбцов — '+fields.length+'\nЗаголовки — '+fields.join(' · ')+'\nСтрок с другой шириной — '+rows.filter(r=>r.length!==fields.length).length;
  }
  function run(kind,input){
    const text=String(input||'').replace(/\r\n?/g,'\n').trim();
    if(!text)throw Error('Добавьте материал после двоеточия или выберите источник.');
    if(text.length>60000)throw Error('Для инструмента выберите до 60 000 символов.');
    const lines=text.split('\n');
    if(kind==='json'){
      try{return JSON.stringify(JSON.parse(text),null,2);}
      catch(e){return 'Ошибка JSON — '+e.message;}
    }
    if(kind==='unique')return [...new Set(lines.map(s=>s.trim()).filter(Boolean))].join('\n');
    if(kind==='count')return 'Слов — '+(text.match(/[\p{L}\p{N}]+/gu)||[]).length+' · символов — '+[...text].length+' · строк — '+lines.length;
    if(kind==='csv')return csv(text);
    if(kind==='tasks')return lines.filter(s=>/^\s*[-+*]\s+\[ \]\s/.test(s)).join('\n')||'Нет незавершённых задач Markdown.';
    if(kind==='outline')return lines.filter(s=>/^#{1,6}\s/.test(s)).join('\n')||'Заголовков Markdown нет.';
    if(kind==='links'||kind==='github'){
      const urls=new Set();
      for(const raw of text.match(/https?:\/\/[^\s<>"']+/gi)||[]){
        try{
          const url=new URL(raw.replace(/[.,;!?)\]]+$/,''));
          if(url.username||url.password)continue;
          if(kind==='github'){
            const part=url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)/);
            if(url.hostname!=='github.com'||!part||['orgs','users','topics','search','settings','features'].includes(part[1]))continue;
            urls.add('https://github.com/'+part[1]+'/'+part[2].replace(/\.git$/,''));
          }else urls.add(url.href);
        }catch{}
      }
      return [...urls].join('\n')||'Подходящих ссылок нет.';
    }
    throw Error('Инструмент недоступен');
  }
  function material(question,context){
    if(context?.trim())return context;
    const text=question.trim();
    if(/^(?:https?:\/\/|[\[{"#])/i.test(text))return text;
    const prefix=text.match(/^[^:\n]{1,100}[:\n]\s*/);
    if(!prefix||!/(?:json|csv|markdown|github|проверь|убери|удали|извлеки|собери|найди|строк|оглавлен|слов|задач|ссылк|репозитори|заголовк)/i.test(prefix[0]))return text;
    return text.slice(prefix[0].length);
  }
  function github(link){
    let u;try{u=new URL(link);}catch{throw Error('Укажите ссылку GitHub на SKILL.md');}
    if(u.origin==='https://github.com'&&!/^\/[\w.-]+\/[\w.-]+\/blob\//.test(u.pathname))throw Error('Откройте сам файл SKILL.md на GitHub');
    const path=u.origin==='https://github.com'?u.pathname.replace(/^\/([\w.-]+)\/([\w.-]+)\/blob\//,'/$1/$2/'):u.pathname;
    if(!['https://github.com','https://raw.githubusercontent.com'].includes(u.origin)||u.username||u.password||u.search||u.hash||
       !/^\/[\w.-]+\/[\w.-]+\/[\w.-]+\/(?:[\w.-]+\/)*SKILL\.md$/.test(path))throw Error('Нужна публичная ссылка GitHub на SKILL.md с версией или веткой');
    return 'https://raw.githubusercontent.com'+path;
  }
  function parse(source){
    const text=source.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trim();
    if(!text||text.length>260000||text.includes('\0'))throw Error('Пустой файл или превышен лимит 260 000 символов');
    function custom(name,body,category){
      if(!name||!body||name.length>90||body.length>16000)throw Error('Проверьте название и текст инструкции (до 16 000 символов).');
      return {name,text:body,category,external:true};
    }
    if(text.startsWith('{')){
      const spec=JSON.parse(text),out=[];
      const add=(name,description,params,type)=>{
        if(typeof name!=='string'||!name.trim())throw Error('Неполное описание операции');
        const info=String(description||'').slice(0,350);
        out.push(custom(name.slice(0,90),'Подготовь пример запроса '+name+'. '+info+' Параметры — '+params.slice(0,40).join(', ')+'. Не выполняй запрос и не придумывай ответ сервиса.',type+' · проект запроса'));
      };
      if(/^3\./.test(spec.openapi)&&spec.paths){
        for(const [path,methods] of Object.entries(spec.paths)){
          for(const [verb,op] of Object.entries(methods)){
            if(!['get','post','put','patch','delete','head','options'].includes(verb))continue;
            const params=[...(methods.parameters||[]),...(op.parameters||[])].map(p=>p.name).filter(Boolean);
            const schema=op.requestBody?.content?.['application/json']?.schema;
            add(verb.toUpperCase()+' '+path,op.summary||op.description,[...params,...Object.keys(schema?.properties||{})],'OpenAPI');
          }
        }
      }else{
        const tools=spec.tools||spec.result?.tools;
        if(Array.isArray(tools))for(const tool of tools)add(tool.name,tool.description,Object.keys(tool.inputSchema?.properties||{}),'MCP');
      }
      if(!out.length||out.length>80)throw Error('Нужен OpenAPI 3 JSON или список MCP tools/list с 1–80 операциями.');
      return out;
    }
    const meta=text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
    const body=text.slice(meta?.[0].length||0).trim();
    const name=meta?.[1].match(/^name:\s*(.+)$/m)?.[1]?.replace(/^['"]|['"]$/g,'')||body.match(/^#\s+(.+)$/m)?.[1];
    return [custom(name?.trim(),body,'SKILL.md')];
  }
  function create(catalog,scope,storage,notify){
    const storageSlot='mango.skills14.'+scope;
    const empty=()=>({hidden:[],imports:[],selection:'auto',watch:true});
    let state=empty();
    try{
      const old=JSON.parse(storage.getItem(storageSlot)||'null');
      if(old&&Array.isArray(old.hidden)&&Array.isArray(old.imports))state={...state,...old};
    }catch{notify('Не удалось прочитать настройки навыков');}
    const all=()=>catalog.concat(state.imports);
    const enabled=()=>all().filter(s=>!state.hidden.includes(s.id));
    function save(next){
      if(next.imports.length>150||JSON.stringify(next).length>1000000)throw Error('Достигнут лимит импорта. Удалите ненужные инструкции.');
      storage.setItem(storageSlot,JSON.stringify(next));state=next;
    }
    function select(value){save({...state,selection:value});}
    function toggle(id,on){
      const hidden=state.hidden.filter(i=>i!==id);
      if(!on)hidden.push(id);
      save({...state,hidden,selection:!on&&state.selection===id?'auto':state.selection});
    }
    function install(items,url=''){
      const imports=[...state.imports];
      for(const item of items){
        const at=imports.findIndex(s=>url?s.url===url:!s.url&&s.name===item.name&&s.category===item.category);
        const row={...item,id:imports[at]?.id||'user-'+crypto.randomUUID(),external:true,url};
        if(at>=0)imports[at]=row;else imports.push(row);
      }
      save({...state,imports});
    }
    function remove(id){
      save({...state,imports:state.imports.filter(s=>s.id!==id),hidden:state.hidden.filter(v=>v!==id),selection:state.selection===id?'auto':state.selection});
    }
    const selection=()=>enabled().some(s=>s.id===state.selection)||state.selection==='off'?state.selection:'auto';
    return {enabled,all,select,toggle,install,remove,selection,
      watch:()=>state.watch,setWatch:value=>save({...state,watch:value}),
      lookup:(prompt,choice=selection())=>resolve(enabled(),choice,prompt)};
  }
  return {create,parse,github,resolve,run,material};
});

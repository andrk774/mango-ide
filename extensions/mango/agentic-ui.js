'use strict';

// Only this public registry, with no workspace context, credentials or arbitrary tool execution.
const endpoint='https://agenticui.in/api/mcp';
const allowed=['search_ui','list_categories','get_component_prompt','get_component_code'];
const safeId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(id);
async function read(response,id){
  if(!response.ok)throw Error('Agentic UI · HTTP '+response.status);
  if(id===undefined){await response.body?.cancel();return;}
  if(!response.body)throw Error('Agentic UI не вернул результат');
  const stream=response.headers.get('content-type')?.includes('text/event-stream');
  const decoder=new TextDecoder();
  let buffer='',size=0;
  function parse(data){
    const msg=JSON.parse(data);
    if(msg?.jsonrpc!=='2.0'||msg.id!==id)return;
    if(msg.error||!msg.result||msg.result.isError)throw Error('Agentic UI отклонил запрос');
    return msg.result;
  }
  for await(const chunk of response.body){
    size+=chunk.byteLength;
    if(size>1024*1024)throw Error('Ответ Agentic UI превышает 1 МБ');
    buffer+=decoder.decode(chunk,{stream:true});
    if(stream){
      const events=buffer.split(/\r?\n\r?\n/);
      buffer=events.pop();
      for(const event of events){
        const data=event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n');
        if(data){const value=parse(data);if(value)return value;}
      }
    }
  }
  if(!stream){const value=parse(buffer+decoder.decode());if(value)return value;}
  throw Error('Нет ответа на запрос Mango UI');
}

async function connect(transport=globalThis.fetch){
  let session,version,seq=0;
  async function rpc(method,params,notify=false){
    const id=notify?undefined:++seq;
    const headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'};
    if(session)headers['Mcp-Session-Id']=session;
    if(version)headers['MCP-Protocol-Version']=version;
    const response=await transport(endpoint,{method:'POST',headers,redirect:'error',credentials:'omit',
      signal:AbortSignal.timeout(15000),body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    if(method==='initialize')session=response.headers.get('mcp-session-id');
    return read(response,id);
  }
  const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'Mango IDE',version:require('./package.json').version}});
  version=init.protocolVersion;
  if(!['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(version)||!init.capabilities?.tools)
    throw Error('Версия MCP не поддерживается');
  await rpc('notifications/initialized',{},true);
  const {tools}=await rpc('tools/list',{});
  const available=allowed.filter(name=>tools.some(t=>t.name===name));
  const found=new Set();
  async function call(name,args){
    if(!available.includes(name))throw Error('Инструмент не поддерживается');
    const data=await rpc('tools/call',{name,arguments:args});
    const text=data.content?.filter(x=>x.type==='text'&&typeof x.text==='string').map(x=>x.text).join('\n');
    if(!text)throw Error('Agentic UI вернул пустой результат');
    return text;
  }
  return {
    available,
    categories:()=>call('list_categories',{type:'components'}),
    async search(query){
      if(typeof query!=='string'||!query.trim()||query.length>120)throw Error('Введите до 120 символов');
      const text=await call('search_ui',{query:query.trim(),type:'components',freeOnly:true,limit:10});
      const results=JSON.parse(text)?.results;
      if(!Array.isArray(results))throw Error('Неизвестный формат каталога Agentic UI');
      found.clear();
      return results.filter(r=>r?.isFree===true&&safeId(r.id)&&typeof r.title==='string').slice(0,10).map(r=>{
        found.add(r.id);
        return {id:r.id,title:r.title.slice(0,100),category:String(r.category||'').slice(0,100),description:String(r.description||'').slice(0,460)};
      });
    },
    detail(id,source=false){
      if(!found.has(id))throw Error('Сначала выберите бесплатный компонент из поиска');
      return source?call('get_component_code',{id}):call('get_component_prompt',{id,agent:'universal'});
    }
  };
}

async function open(v,a,view){
  const {escape}=require('./tool-view');
  const input=await v.window.showInputBox({title:'Agentic UI · бесплатные компоненты',prompt:'Только поисковая фраза будет отправлена на agenticui.in. Например, sidebar или buttons. Введите /categories для списка категорий.'});
  const query=input?.trim();
  if(!query)return;
  if(query.length>120||a.clean(query)!==query||a.core().redact(query,a.keys())!==query)throw Error('Укажите короткий запрос без приватных данных');
  const doc=async content=>v.window.showTextDocument(await v.workspace.openTextDocument({language:'plaintext',content}),{preview:true});
  const client=await connect();
  if(query==='/categories')return doc(await client.categories());
  const results=await client.search(query);
  const html=results.map((r,i)=>'<article><small>'+escape(r.category)+'</small><h2>'+escape(r.title)+'</h2><p>'+escape(r.description)+'</p><div class="controls">'+
    (client.available.includes('get_component_prompt')?'<button data-do="prompt" data-id="'+i+'">Промпт</button>':'')+
    (client.available.includes('get_component_code')?'<button data-do="source" data-id="'+i+'">Исходный текст</button>':'')+
    '<button data-do="visit" data-id="'+i+'">Страница</button></div></article>').join('');
  view.show('agentic','Agentic UI · '+query,'Только бесплатные компоненты. Ответы MCP открываются как текст. Проверьте лицензию перед использованием.',[],
    '<p><button data-do="again">Новый поиск</button></p>'+(html?'<div class="cards">'+html+'</div>':'<p>Ничего не найдено. Попробуйте другой запрос.</p>'),
    async(action,index)=>{
      if(action==='again')return open(v,a,view);
      const item=Number.isInteger(index)&&results[index];
      if(!item)return;
      if(action==='visit')return v.env.openExternal(v.Uri.parse('https://agenticui.in/components/'+item.id));
      if(action==='prompt'||action==='source')return doc(await client.detail(item.id,action==='source'));
    });
}
module.exports={connect,open};

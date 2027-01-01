'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {component,parse,defaults,presets}=require('../ui-studio');
const hex=require('../hex-view');
const {connect}=require('../agentic-ui');
const {batch,totals}=require('../ai-requests');
const {Ledger}=require('../../../packages/core/ledger.cjs');
const {OpenAIProvider}=require('../../../packages/core/provider.cjs');

test('Mango UI exports standalone markup, validates AI fields and escapes model text',()=>{
  for(const [i,[key]] of presets.entries()){
    const design=defaults(i);
    const current=component({...design,title:'<img src=x>'});
    assert(current.html.includes('mu-'+key));
    assert(current.source.includes(current.css));
    assert(current.html.includes('&lt;img src=x&gt;'));
    assert.doesNotMatch(current.html,/<img|<script/);
    assert.deepEqual(parse('```json\n'+JSON.stringify(design)+'\n```'),design);
    for(const changed of [{accent:'red;display:none'},{radius:49},{radius:'4px'},{kind:'<style>'},{action:''}]){
      assert.throws(()=>component({...design,...changed}));
    }
  }
});

test('HEX reads bounded pages, escapes ASCII, follows offsets and never modifies a file',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-hex-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'bytes.bin');
  const bytes=Buffer.alloc(hex.pageSize*2+3,255);
  bytes.write('<script>');bytes[bytes.length-1]=0;
  await fs.writeFile(file,bytes);
  const front=await hex.readPage(file);
  assert.equal(front.data.length,hex.pageSize);
  assert.doesNotMatch(hex.render(front),/<script>/);
  assert.equal(hex.parseOffset('0x20',bytes.length),32);
  assert.equal(hex.parseOffset('010',bytes.length),10);
  for(const invalid of ['-1','0x','0.5','1e3','',String(bytes.length)])assert.throws(()=>hex.parseOffset(invalid,bytes.length));
  const end=await hex.readPage(file,bytes.length-1);
  assert.equal(end.data.length,3);assert.match(hex.render(end),/BIN 00000000/);
  let actions,body;
  const v={workspace:{isTrusted:true},window:{showInputBox:async()=>'0x201'}};
  const {hex:open}=hex.register(v,{}, {onClose(){},show(k,title,hint,nav,html,dispatch){body=html;actions=dispatch;}});
  await open({scheme:'file',fsPath:file});
  await actions('go');assert.match(body,/0x00000201/);
  await actions('next');assert.match(body,/0x00000400/);
  await actions('prev');await actions('byte',2);assert.match(body,/0x00000202/);
  assert.deepEqual(await fs.readFile(file),bytes);
  await fs.writeFile(file,'');
  await actions('refresh');assert.match(body,/Файл пуст/);
});

test('Agentic UI negotiates MCP, handles SSE and restricts details to free search results',async()=>{
  const calls=[];
  const transport=async(url,options)=>{
    assert.equal(url,'https://agenticui.in/api/mcp');
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
    const {method,id,params}=JSON.parse(options.body);
    assert(!options.headers.Authorization);
    if(calls.length)assert.equal(options.headers['Mcp-Session-Id'],'fixture-session');
    calls.push(method);
    if(method==='notifications/initialized')return new Response(null,{status:202});
    if(method==='initialize')return Response.json({jsonrpc:'2.0',id,result:{protocolVersion:'2024-11-05',capabilities:{tools:{}}}},{headers:{'mcp-session-id':'fixture-session'}});
    if(method==='tools/list')return Response.json({jsonrpc:'2.0',id,result:{tools:['search_ui','get_component_prompt','get_component_code','other'].map(name=>({name}))}});
    if(params.name==='search_ui')assert.deepEqual(params.arguments,{query:'button',type:'components',freeOnly:true,limit:10});
    const text=params.name==='search_ui'?JSON.stringify({results:[{title:'A',id:'a',isFree:true},{title:'B',id:'b',isFree:false}]}):params.name;
    return new Response('event: message\r\ndata: '+JSON.stringify({jsonrpc:'2.0',id,result:{content:[{type:'text',text}]}})+'\r\n\r\n',{headers:{'content-type':'text/event-stream'}});
  };
  const client=await connect(transport);
  assert(!client.available.includes('other'));
  assert.equal((await client.search('button')).length,1);
  assert.throws(()=>client.detail('b'));
  assert.equal(await client.detail('a'),'get_component_prompt');
  assert.equal(await client.detail('a',true),'get_component_code');
  assert.equal(calls.length,6);
  await assert.rejects(connect(async()=>new Response('unavailable',{status:503})),/503/);
});

test('four-profile comparison reserves the whole batch and keeps partial usage visible',async()=>{
  const signal=new AbortController().signal,book=new Ledger(1);
  let sent=0;
  const jobs=[...require('../model-settings').presets.filter(p=>p.kind==='openai'),{kind:'anthropic'},{kind:'responses'}].map(({kind,endpoint},i)=>({
    p:{providerKind:kind,endpoint,id:String(i),model:'model',taskBudget:.25},
    client:{ceiling:()=>.14,complete:async()=>{sent++;return {text:'answer',toolCalls:[],usage:i?{total_tokens:10}:null,costUsd:.01};}}
  }));
  await assert.rejects(batch([...jobs,jobs[0]],[],book,signal));
  await assert.rejects(batch(jobs,[],new Ledger(.45),signal));assert.equal(sent,0);
  assert.equal((await batch(jobs,[],book,signal)).length,4);
  assert.equal(book.snapshot().spent,.04);
  const rows=totals(book.snapshot());
  assert.equal(rows[0].missing,1);assert.deepEqual(rows.map(r=>r.provider),['Kimi','Qwen','anthropic','responses']);
  const html=require('../ai-center').render([],null,{routes:{}},book.snapshot());
  assert.equal(html.match(/<progress /g).length,12);assert(html.includes(' + ?'));
});

test('Kimi and Qwen use bounded chat completions without an empty tools array',async()=>{
  for(const {endpoint,model} of require('../model-settings').presets.filter(p=>p.kind==='openai')){
    const client=new OpenAIProvider({endpoint,model,apiKey:'fixture',maxOutputTokens:128,inputUsdPerMillion:1,outputUsdPerMillion:2,
      fetch:async(url,options)=>{
        assert.equal(url,endpoint+'/chat/completions');
        const body=JSON.parse(options.body);
        assert.equal(body.max_tokens,128);
        assert(!('max_completion_tokens' in body));assert(!('tools' in body));
        return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}\n\ndata: [DONE]\n\n');
      }});
    const result=await client.complete([{role:'user',content:'test'}],[]);assert.equal(result.text,'ok');assert.equal(result.usage.total_tokens,3);
  }
});

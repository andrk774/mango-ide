'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {OpenAIProvider}=require('../provider.cjs');
const {ResponsesProvider}=require('../responses-provider.cjs');
const {AnthropicProvider}=require('../anthropic-provider.cjs');

const config={apiKey:'synthetic-key',model:'fixture',inputUsdPerMillion:3,outputUsdPerMillion:9};
const prices={read:0.3,write:4,write1h:6};
const counts={input_tokens:7,output_tokens:5,cache_read_input_tokens:1000,cache_creation_input_tokens:100};
function anthropic(usage,rates){
  return new AnthropicProvider({...config,cachePrices:{fixture:rates},fetch:async(_url,options)=>{
    assert.doesNotMatch(options.body,/cache/);
    return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:'ok'}],usage}));
  }});
}
test('Anthropic counts input, reads, writes and output even when a cache price is missing',async()=>{
  const incomplete=await anthropic(counts,{read:0}).complete([],[]);
  assert.equal(incomplete.usage.prompt_tokens,1107);
  assert.equal(incomplete.usage.completion_tokens,5);
  assert.equal(incomplete.usage.total_tokens,1112);
  assert.equal(incomplete.usage.cache_read_input_tokens,1000);
  assert.equal(incomplete.usage.cache_creation_input_tokens,100);
  assert.equal(incomplete.costUsd,null);
  assert.equal((await anthropic(counts,{write:4}).complete([],[])).costUsd,null);
  assert.equal((await anthropic(counts,prices).complete([],[])).costUsd,766/1e6);
  assert.equal((await anthropic(counts,{read:0,write:0}).complete([],[])).costUsd,66/1e6);
});
test('Anthropic bills 5m and 1h writes exactly once and reserves the highest rate',async()=>{
  const cache_creation={ephemeral_5m_input_tokens:70,ephemeral_1h_input_tokens:30};
  const usage={...counts,cache_creation};
  const provider=anthropic(usage,prices);
  const answer=await provider.complete([],[]);
  assert.deepEqual(answer.usage.cache_creation,cache_creation);
  assert.equal(answer.usage.total_tokens,1112);
  assert.equal(answer.costUsd,826/1e6);
  assert.equal(provider.ceiling([],[]),((Buffer.byteLength(JSON.stringify({messages:[],tools:[]}))+4096)*6+4096*9)/1e6);
  assert.equal((await anthropic(usage,{read:0,write:0}).complete([],[])).costUsd,null);
  delete usage.cache_creation_input_tokens;
  assert.equal((await anthropic(usage,prices).complete([],[])).costUsd,826/1e6);
});
test('Anthropic rejects inconsistent cache totals, malformed counters and unsafe sums',async()=>{
  for(const extra of [{cache_read_input_tokens:-1},{cache_creation_input_tokens:0.5},
    {cache_creation:{ephemeral_5m_input_tokens:102}},{cache_creation:{ephemeral_1h_input_tokens:'100'}},
    {cache_read_input_tokens:Number.MAX_SAFE_INTEGER}]){
    await assert.rejects(anthropic({...counts,...extra},prices).complete([],[]),/Invalid Anthropic usage/);
  }
});
function openai(Provider,cached,cachePrices){
  return new Provider({...config,cachePrices,fetch:async(_url,options)=>{
    assert.doesNotMatch(options.body,/cache/);
    const details={cached_tokens:cached};
    if(Provider===ResponsesProvider)return new Response(JSON.stringify({
      status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'ok'}]}],
      usage:{input_tokens:100,output_tokens:5,total_tokens:105,input_tokens_details:details}
    }));
    const usage={prompt_tokens:100,completion_tokens:5,total_tokens:105,prompt_tokens_details:details};
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:'ok'},finish_reason:'stop'}],usage})+'\n\ndata: [DONE]\n\n');
  }});
}
for(const Provider of [OpenAIProvider,ResponsesProvider]){
  test(Provider.name+' subtracts cached reads from regular input and respects the requested model',async()=>{
    const answer=await openai(Provider,80,{fixture:{read:0.5},other:{read:50}}).complete([],[]);
    assert.equal(answer.usage.prompt_tokens_details.cached_tokens,80);
    assert.equal(answer.usage.prompt_tokens,100);
    assert.equal(answer.usage.total_tokens,105);
    assert.equal(answer.costUsd,145/1e6);
    assert.equal((await openai(Provider,100,{fixture:{read:0}}).complete([],[])).costUsd,45/1e6);
    const legacy=await openai(Provider,80,{other:{read:0}}).complete([],[]);
    assert.equal(legacy.costUsd,345/1e6);
    assert.equal(legacy.usage.cache_cost_basis,'input-ceiling');
    assert(openai(Provider,80,{fixture:{read:6}}).ceiling([],[])>openai(Provider,80).ceiling([],[]));
  });
  test(Provider.name+' rejects invalid cache reads',async()=>{
    for(const cached of [-1,'5',0.25,101,null]){
      await assert.rejects(openai(Provider,cached).complete([],[]),/Invalid .* usage/);
    }
  });
}
test('Invalid price tables cannot reach transport and local rates stay zero',()=>{
  for(const cachePrices of [null,[],{fixture:null},{fixture:{read:NaN}},{fixture:{read:'0'}},
    {fixture:{read:-1}},{fixture:{write1h:Infinity}},{fixture:{write1m:1}}]){
    assert.throws(()=>new AnthropicProvider({...config,cachePrices}).ceiling([],[]),/cache price/);
  }
  const local=new OpenAIProvider({...config,local:true,endpoint:'http://localhost',cachePrices:{fixture:prices}});
  assert.equal(local.ceiling([],[]),0);
});

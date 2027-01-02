'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {configure}=require('../model-settings');
const {Profiles,kind,label}=require('../ai-profiles');
const {AnthropicProvider}=require('../../../packages/core/anthropic-provider.cjs');
const {randomUUID}=require('node:crypto');

function fixture(overrides={},preset='KeyOneDay · Claude'){
  let stored;
  const secret=randomUUID();
  const answers={
    'Верхняя цена входа USD / миллион токенов (для всех выбранных моделей)':'1',
    'Верхняя цена выхода USD / миллион токенов (для всех выбранных моделей)':'2',
    'Источник и дата проверки тарифов':'fixture',...overrides
  };
  const v={
    workspace:{getConfiguration:()=>({get:(key,d)=>key==='model'?'previous-model':d})},
    window:{
      showQuickPick:async items=>items.find(x=>x.label===preset),
      showInputBox:async input=>{
        if(input.password){
          assert.equal(input.value,undefined);
          assert(input.prompt.includes(answers['Базовый адрес API']||'https://api.keyoneday.ru/v1'));
          return secret;
        }
        return Object.hasOwn(answers,input.title)?answers[input.title]:input.value;
      }
    }
  };
  const assistant={
    context:{globalState:{get:()=>stored,update:async(k,s)=>{stored=s;}}},
    vault:{supported:false},publish(){}
  };
  assistant.profiles=new Profiles(v,assistant);
  return {run:()=>configure(v,assistant),assistant,secret,read:()=>stored};
}

test('KeyOneDay preset routes to Claude Messages with session-only credentials',async()=>{
  const {run,assistant,secret,read}=fixture();
  const p=await run();
  assert.equal(p.endpoint,'https://api.keyoneday.ru/v1');
  assert.equal(p.model,'claude-sonnet-5');
  assert.equal(p.providerKind,'anthropic');
  assert.equal(p.localModel,false);
  assert.equal(label(p),'KeyOneDay · claude-sonnet-5');
  assert.equal(kind({...p,providerKind:'openai'}),'openai');
  assert.equal(p.persist,false);
  assert(!JSON.stringify(read()).includes(secret));
  const client=new AnthropicProvider({
    endpoint:p.endpoint,model:p.model,apiKey:await assistant.profiles.key(p),
    inputUsdPerMillion:p.inputPrice,outputUsdPerMillion:p.outputPrice,
    fetch:async (url,opts)=>{
      assert.equal(url,'https://api.keyoneday.ru/v1/messages');
      assert.equal(opts.headers['x-api-key'],secret);
      assert.equal(JSON.parse(opts.body).model,p.model);
      assert(!opts.body.includes(secret));
      return Response.json({content:[{type:'text',text:'OK'}],stop_reason:'end_turn',usage:{input_tokens:3,output_tokens:1}});
    }
  });
  assert.equal((await client.complete([{role:'user',content:'test'}],[])).text,'OK');
});

test('KeyOneDay Opus uses its own model and the selected secret only for Anthropic Messages',async()=>{
  const {run,assistant,secret,read}=fixture({},'KeyOneDay · Opus 5');
  const p=await run();
  assert.equal(p.model,'claude-opus-5');
  assert.equal(p.providerKind,'anthropic');
  assert.equal(p.endpoint,'https://api.keyoneday.ru/v1');
  assert.equal(assistant.profiles.current.id,p.id);
  assert.equal(await assistant.profiles.key(p,false),secret);
  assert(!JSON.stringify(read()).includes(secret));
  assert.equal(label(p),'KeyOneDay · claude-opus-5');
  const changed=await fixture({'Основная модель':'provider-variant'},'KeyOneDay · Opus 5').run();
  assert.equal(changed.model,'provider-variant');
});

test('editing the preset keeps custom fields and never restores defaults on a blank entry',async()=>{
  const p=await fixture({'Базовый адрес API':'https://example.org/v1','Основная модель':'my-model'}).run();
  assert.equal(label(p),'Claude · my-model');
  assert.equal(p.endpoint,'https://example.org/v1');
  assert.equal(p.planModel,'');
  for(const field of ['Базовый адрес API','Основная модель']){
    const blank=fixture({[field]:' '});
    await assert.rejects(blank.run(),/адрес API|основную модель/);
    assert.equal(blank.read(),undefined);
    const cancelled=fixture({[field]:undefined});
    assert.equal(await cancelled.run(),undefined);
    assert.equal(cancelled.read(),undefined);
  }
});

test('model and price defaults stay with the provider, endpoint and chosen models',async()=>{
  const old={providerKind:'openai',localModel:false,endpoint:'https://api.openai.com/v1/',
    model:'gpt-main',explainModel:'gpt-docs',fixModel:'gpt-fix',planModel:'gpt-plan',
    inputPrice:3,outputPrice:9,pricingSource:'old rates'};
  async function defaults(label,address,model){
    const fields=[];
    const v={
      workspace:{getConfiguration:()=>({get:(key,d)=>old[key]??d})},
      window:{
        showQuickPick:async items=>items.find(i=>i.label.startsWith(label)),
        showInputBox:async ({title,value,password})=>{
          if(password)return undefined;
          if(title==='Базовый адрес API')return address??value;
          if(title==='Лимит USD на одну задачу')return value;
          fields.push(value);
          return title==='Основная модель'?(model??value):value||'';
        }
      }
    };
    await configure(v,{});
    return fields;
  }
  const empty=['','','','','','',''];
  assert.deepEqual(await defaults('Anthropic',undefined,'claude'),empty);
  assert.deepEqual(await defaults('OpenAI /','https://other.example/v1','custom'),empty);
  assert.deepEqual(await defaults('OpenAI Responses',undefined,'responses-model'),empty);
  assert.deepEqual(await defaults('KeyOneDay','https://other.example/v1','custom'),empty);
  const models=['gpt-main','gpt-docs','gpt-fix','gpt-plan'];
  assert.deepEqual(await defaults('OpenAI /'),[...models,'3','9','old rates']);
  assert.deepEqual(await defaults('OpenAI /',undefined,'gpt-new'),[...models,'','','']);
});

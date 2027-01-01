'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {OpenAIProvider}=require('../provider.cjs');

const client=body=>new OpenAIProvider({
  apiKey:'synthetic-key',model:'test-model',inputUsdPerMillion:1,outputUsdPerMillion:2,
  fetch:async()=>new Response(body)
});
const frame=value=>'data: '+JSON.stringify(value)+'\r\n\r\n';
const finish=frame({choices:[{delta:{content:'OK synthetic-key'},finish_reason:'stop'}]});
const usage={prompt_tokens:15,completion_tokens:3,total_tokens:18};

test('a complete SSE response releases the body at [DONE] without waiting for EOF',async()=>{
  const chunks=[finish+frame({choices:[],usage})+'data: [DO','NE]\r\n\r','\n'];
  let cancelled=false,visible='';
  const body=new ReadableStream({
    pull(controller){
      if(!chunks.length)throw Error('Unexpected read after [DONE]');
      controller.enqueue(new TextEncoder().encode(chunks.shift()));
    },
    cancel(){cancelled=true;}
  },{highWaterMark:0});
  const answer=await client(body).complete([],[],{onText:t=>{visible+=t;}});
  assert.equal(cancelled,true);
  assert.equal(visible,'OK [REDACTED]');
  assert.equal(answer.text,visible);
  assert.deepEqual(answer.usage,usage);
  assert.equal(answer.costUsd,21/1e6);
});

test('[DONE] cannot bypass finish, framing or usage validation',async()=>{
  const end='data: [DONE]\n\n';
  await assert.rejects(client(finish+'data: [DONE]\n').complete([],[]),/incomplete/);
  await assert.rejects(client(end+finish).complete([],[]),/incomplete/);
  await assert.rejects(client(finish+frame({usage:{...usage,total_tokens:-1}})+end).complete([],[]),/Invalid provider usage/);
});

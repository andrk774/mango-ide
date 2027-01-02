'use strict';

const PACK='keyoneday-pack';
function isKeyOneDayPack(config){
  if(config.billingMode!==PACK)return false;
  if(config.providerKind!=='anthropic'||config.local!==false||config.endpoint!=='https://api.keyoneday.ru/v1'){
    throw Error('KeyOneDay token packages require the remote Anthropic endpoint https://api.keyoneday.ru/v1');
  }
  return true;
}

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const tokens=value=>Number.isSafeInteger(value)&&value>=0;

// Rates are USD per million tokens, indexed by the requested model within one profile.
function validateCachePrices(prices){
  if(!record(prices))throw Error('Invalid cache price table');
  for(const [model,rates] of Object.entries(prices)){
    if(!model.trim()||model.length>180||/[\r\n\0]/.test(model)||!record(rates))throw Error('Invalid cache price table');
    for(const [key,rate] of Object.entries(rates)){
      if(!['read','write','write1h'].includes(key)||!Number.isFinite(rate)||rate<0)throw Error('Invalid cache price');
    }
  }
}

// Chat and Responses both include cache hits in the regular input count.
function openAIAccounting(usage,provider,source='provider'){
  if(usage==null)return {usage:null,costUsd:provider.local?0:null};
  const {prompt_tokens:input,completion_tokens:output,total_tokens:total,prompt_tokens_details:details}=usage;
  const read=details?.cached_tokens===undefined?0:details.cached_tokens;
  if(![input,output,total,read].every(tokens)||input+output!==total||read>input||details!=null&&!record(details)){
    throw Error('Invalid '+source+' usage');
  }
  if(provider.local)return {usage,costUsd:0};
  // Legacy profiles supply an input ceiling for all prompt tokens. Don't infer a discount.
  const {inputRate,outputRate,cacheRates}=provider;
  if(read&&cacheRates.read===undefined)usage.cache_cost_basis='input-ceiling';
  const costUsd=((input-read)*inputRate+read*(cacheRates.read??inputRate)+output*outputRate)/1e6;
  return {usage,costUsd};
}

// Anthropic reports uncached input and additional cache buckets. An aggregate
// creation count and its optional TTL breakdown describe the same writes.
function anthropicUsage(raw){
  if(raw==null)return null;
  const {input_tokens:input,output_tokens:output,cache_read_input_tokens:read=0,cache_creation:split}=raw;
  if(split!=null&&!record(split))throw Error('Invalid Anthropic usage');
  const {ephemeral_5m_input_tokens:short=0,ephemeral_1h_input_tokens:long=0}=split??{};
  const {cache_creation_input_tokens:writes=short+long}=raw;
  const prompt=input+read+writes,total=prompt+output;
  if(![input,output,read,short,long,writes,prompt,total].every(tokens)||split&&short+long!==writes){
    throw Error('Invalid Anthropic usage');
  }
  const usage={prompt_tokens:prompt,completion_tokens:output,total_tokens:total};
  if(raw.cache_read_input_tokens!==undefined)usage.cache_read_input_tokens=read;
  if(raw.cache_creation_input_tokens!==undefined||split)usage.cache_creation_input_tokens=writes;
  if(split)usage.cache_creation={ephemeral_5m_input_tokens:short,ephemeral_1h_input_tokens:long};
  return usage;
}

function anthropicAccounting(raw,provider){
  const usage=anthropicUsage(raw);
  if(isKeyOneDayPack(provider))return {usage,costUsd:null,billingMode:PACK};
  if(!usage)return {usage:null,costUsd:null};
  const {inputRate,outputRate,cacheRates}=provider;
  const {cache_read_input_tokens:read=0,cache_creation_input_tokens:writes=0}=usage;
  const long=usage.cache_creation?.ephemeral_1h_input_tokens??0;
  const standard=writes-long;
  if((read&&cacheRates.read===undefined)||(standard&&cacheRates.write===undefined)||(long&&cacheRates.write1h===undefined)){
    return {usage,costUsd:null};
  }
  const costUsd=(raw.input_tokens*inputRate+raw.output_tokens*outputRate+
    read*(cacheRates.read??0)+standard*(cacheRates.write??0)+long*(cacheRates.write1h??0))/1e6;
  return {usage,costUsd};
}

module.exports={PACK,isKeyOneDayPack,validateCachePrices,openAIAccounting,anthropicUsage,anthropicAccounting};

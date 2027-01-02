'use strict';
const {redact}=require('./workspace.cjs');
const {PACK,validateCachePrices,openAIAccounting}=require('./provider-pricing.cjs');
class OpenAIProvider{
 constructor({billingMode,apiKey,model,endpoint='https://api.openai.com/v1',maxOutputTokens=4096,timeoutMs=90000,inputUsdPerMillion,outputUsdPerMillion,cachePrices={},fetch:transport=globalThis.fetch,local=false}={}){
  if(billingMode===PACK)throw Error('KeyOneDay token packages require the Anthropic adapter');
  const url=new URL(endpoint);if((!local&&url.protocol!=='https:')||(local&&(!['http:','https:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)))||url.username||url.password||url.search||url.hash)throw Error('Provider requires a trusted HTTPS endpoint');
  if(!Number.isInteger(maxOutputTokens)||maxOutputTokens<1||maxOutputTokens>16384)throw Error('Invalid token cap');
  validateCachePrices(cachePrices);
  this.cacheRates=!local&&Object.hasOwn(cachePrices,model)?{...cachePrices[model]}:{};
  this.local=local;this.apiKey=local?'':apiKey;this.model=model;this.endpoint=endpoint.replace(/\/$/,'');this.maxOutputTokens=maxOutputTokens;this.timeoutMs=timeoutMs;this.inputRate=local?0:inputUsdPerMillion;this.outputRate=local?0:outputUsdPerMillion;this.fetch=transport;
 }
 validateContext(messages,tools,{requirePrices=true}={}){
  if((!this.local&&!this.apiKey)||!this.model)throw Error('Provider is not configured');
  if(requirePrices&&![this.inputRate,this.outputRate].every(x=>Number.isFinite(x)&&x>=0))throw Error('Configure price ceilings first');
  const encoded=JSON.stringify({messages,tools});
  if(this.apiKey&&encoded.includes(this.apiKey))throw Error('Known credential excluded from model context');
  const bytes=Buffer.byteLength(encoded);
  if(bytes>300000)throw Error('Model context exceeds limit');
  return bytes;
 }
 ceiling(messages,tools){
  const bytes=this.validateContext(messages,tools);
  const inputCeiling=Math.max(this.inputRate,...Object.values(this.cacheRates));
  const usd=((bytes+4096)*inputCeiling+this.maxOutputTokens*this.outputRate)/1e6;
  if(!Number.isFinite(usd))throw Error('Invalid price ceiling');
  return usd;
 }
 async complete(messages,tools,{signal,onText=()=>{}}={}){
  this.ceiling(messages,tools);signal?.throwIfAborted();
  const combined=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(this.timeoutMs)]);
  const kimi=this.endpoint==='https://api.moonshot.ai/v1';
  const qwen=this.endpoint==='https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
  const payload={model:this.model,messages,stream:true,stream_options:{include_usage:true}};
  if(tools?.length)payload.tools=tools;
  payload[kimi||qwen?'max_tokens':'max_completion_tokens']=this.maxOutputTokens;
  if(kimi&&this.model==='kimi-k2.5')payload.thinking={type:'disabled'};
  if(qwen&&this.model==='qwen-plus')payload.enable_thinking=false;
  const started=performance.now();let firstContentMs=null;
  let response;try{response=await this.fetch(this.endpoint+'/chat/completions',{method:'POST',redirect:'error',signal:combined,headers:{'Content-Type':'application/json',...(!this.local?{Authorization:'Bearer '+this.apiKey}:{})},body:JSON.stringify(payload)});}catch(e){throw Error(combined.aborted?'Model request interrupted; cost may be unknown':'Model transport failed; cost may be unknown');}
  if(!response.ok)throw Error('Model returned HTTP '+response.status);
  if(!response.body)throw Error('Model returned no stream');
  const decoder=new TextDecoder();let buffer='',total=0,text='',streamLine='',usage=null,done=false,finish=null;const calls=new Map();
  const process=(event)=>{const data=event.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!data)return;if(data==='[DONE]'){done=true;return;}const value=JSON.parse(data);if(value.error)throw Error('Provider stream failed');if(value.usage)usage=value.usage;const choice=value.choices?.[0];if(!choice)return;if(choice.finish_reason)finish=choice.finish_reason;const delta=choice.delta||{};if(typeof delta.content==='string'){if(delta.content&&firstContentMs===null)firstContentMs=Math.max(0,Math.round(performance.now()-started));text+=delta.content;streamLine+=delta.content;let newline;while((newline=streamLine.indexOf('\n'))>=0){onText(redact(streamLine.slice(0,newline+1),[this.apiKey]));streamLine=streamLine.slice(newline+1);}}for(const call of delta.tool_calls||[]){if(!Number.isInteger(call.index)||call.index<0||call.index>15)throw Error('Invalid tool call index');const old=calls.get(call.index)||{id:'',type:'function',function:{name:'',arguments:''}};if(call.id)old.id=call.id;if(call.function?.name)old.function.name+=call.function.name;if(call.function?.arguments)old.function.arguments+=call.function.arguments;calls.set(call.index,old);}};
  frames: for await(const chunk of response.body){
   combined.throwIfAborted();
   total+=chunk.byteLength;
   if(total>2*1024*1024)throw Error('Provider response too large');
   buffer=(buffer+decoder.decode(chunk,{stream:true})).replace(/\r\n/g,'\n');
   let boundary;
   while((boundary=buffer.indexOf('\n\n'))>=0){
    process(buffer.slice(0,boundary));
    // A gateway can keep HTTP open after [DONE]. Exit for-await to release the reader.
    if(done)break frames;
    buffer=buffer.slice(boundary+2);
   }
  }
  combined.throwIfAborted();if(!done||!['stop','tool_calls'].includes(finish))throw Error('Model stream incomplete; cost may be unknown');
  const accounting=openAIAccounting(usage,this);
  if(streamLine)onText(redact(streamLine,[this.apiKey]));
  for(const call of calls.values())if(!call.id||!call.function.name)throw Error('Incomplete tool call');
  return {performance:{ttftMs:firstContentMs,source:'first-streamed-text'},requestId:response.headers.get('x-request-id'),text:redact(text,[this.apiKey]),toolCalls:[...calls.values()],...accounting,model:this.model};
 }
}
module.exports={OpenAIProvider};

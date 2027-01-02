'use strict';
const {OpenAIProvider}=require('./provider.cjs');
const {PACK,isKeyOneDayPack,anthropicAccounting}=require('./provider-pricing.cjs');
const {redact}=require('./workspace.cjs');
function anthropicMessages(messages){
  const system=[],result=[];
  for(const m of messages){
    if(m.role==='system'){system.push(m.content);continue;}
    const role=m.role==='tool'?'user':m.role,content=[];
    if(!['user','assistant'].includes(role))throw Error('Unsupported conversation role');
    if(m.role==='tool')content.push({type:'tool_result',tool_use_id:m.tool_call_id,content:m.content});
    else {if(m.content)content.push({type:'text',text:m.content});for(const call of m.tool_calls||[])content.push({type:'tool_use',id:call.id,name:call.function.name,input:JSON.parse(call.function.arguments)});}
    if(!content.length)continue;
    if(result.at(-1)?.role===role)result.at(-1).content.push(...content);else result.push({role,content});
  }
  return {system:system.join('\n'),messages:result};
}
class AnthropicProvider extends OpenAIProvider {
  constructor(config){
    const prepaid=isKeyOneDayPack(config);
    const {billingMode,...options}=config;
    super({...options,local:false,endpoint:config.endpoint||'https://api.anthropic.com/v1'});
    if(prepaid){this.billingMode=PACK;this.providerKind='anthropic';}
  }
  ceiling(messages,tools){
    if(!isKeyOneDayPack(this))return super.ceiling(messages,tools);
    this.validateContext(messages,tools,{requirePrices:false});
    // No USD reservation is required. The token debit belongs to the gateway.
    return 0;
  }
  async complete(messages,tools,{signal,onText=()=>{}}={}){
    this.ceiling(messages,tools);signal?.throwIfAborted();
    const combined=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(this.timeoutMs)]);
    const payload={...anthropicMessages(messages),model:this.model,max_tokens:this.maxOutputTokens,tools:tools.map(({function:f})=>({name:f.name,description:f.description,input_schema:f.parameters}))};
    let response;try{response=await this.fetch(this.endpoint+'/messages',{method:'POST',redirect:'error',signal:combined,headers:{'Content-Type':'application/json','x-api-key':this.apiKey,'anthropic-version':'2023-06-01'},body:JSON.stringify(payload)});}catch{throw Error('Anthropic transport failed; cost may be unknown');}
    if(!response.ok){
      if(this.billingMode===PACK){
        const hint={400:'Проверьте ID модели и размер запроса.',401:'Проверьте API-ключ.',403:'Проверьте срок пакета, остаток токенов и доступ к модели.',404:'Уточните название модели у провайдера.',429:'Лимит запросов. Попробуйте позднее.'};
        throw Error('KeyOneDay · HTTP '+response.status+' · '+(hint[response.status]||'Не удалось получить ответ.'));
      }
      throw Error('Anthropic returned HTTP '+response.status);
    }
    if(!response.body)throw Error('Anthropic returned no response');
    let encoded='',size=0;const decoder=new TextDecoder();
    for await(const chunk of response.body){combined.throwIfAborted();size+=chunk.byteLength;if(size>2*1024*1024)throw Error('Anthropic response too large');encoded+=decoder.decode(chunk,{stream:true});}
    const value=JSON.parse(encoded+decoder.decode());combined.throwIfAborted();
    if(!Array.isArray(value.content)||!['end_turn','tool_use'].includes(value.stop_reason)){
      const error=Error('Anthropic response incomplete; cost may be unknown');
      if(this.billingMode===PACK)Object.assign(error,anthropicAccounting(value.usage,this));
      throw error;
    }
    const accounting=anthropicAccounting(value.usage,this);
    const toolCalls=value.content.filter(c=>c.type==='tool_use').map(c=>{if(typeof c.id!=='string'||typeof c.name!=='string'||!c.input||typeof c.input!=='object')throw Error('Invalid Anthropic tool call');return {id:c.id,type:'function',function:{name:c.name,arguments:JSON.stringify(c.input)}};});
    if(toolCalls.length>16)throw Error('Too many tool calls');
    const text=redact(value.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'),[this.apiKey]);if(!text.trim()&&!toolCalls.length)throw Error('Anthropic returned no usable answer');onText(text);
    return {requestId:value.id||response.headers.get('request-id'),model:value.model||this.model,text,toolCalls,...accounting};
  }
}
module.exports={AnthropicProvider,anthropicMessages};

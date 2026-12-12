'use strict';
const {OpenAIProvider}=require('./provider.cjs');
const {redact}=require('./workspace.cjs');
function inputItems(messages){
  const input=[];
  for(const message of messages){
    if(message.role==='tool')input.push({type:'function_call_output',call_id:message.tool_call_id,output:message.content});
    else if(message.role==='assistant'&&Array.isArray(message.response_items))input.push(...message.response_items);
    else {
      if(message.content)input.push({role:message.role,content:message.content});
      for(const call of message.tool_calls||[])input.push({type:'function_call',call_id:call.id,name:call.function.name,arguments:call.function.arguments});
    }
  }
  return input;
}
class ResponsesProvider extends OpenAIProvider {
  constructor(config){super({...config,local:false});}
  async complete(messages,tools,{signal,onText=()=>{}}={}){
    this.ceiling(messages,tools);signal?.throwIfAborted();
    const combined=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(this.timeoutMs)]);
    const payload={model:this.model,input:inputItems(messages),tools:tools.map(t=>({type:'function',...t.function})),
      store:false,include:['reasoning.encrypted_content'],max_output_tokens:this.maxOutputTokens,parallel_tool_calls:false};
    let response;
    try{response=await this.fetch(this.endpoint+'/responses',{method:'POST',redirect:'error',signal:combined,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.apiKey},body:JSON.stringify(payload)});}
    catch{throw Error('Responses request interrupted or unavailable; cost may be unknown');}
    if(!response.ok)throw Error('Responses returned HTTP '+response.status);
    if(!response.body)throw Error('Responses returned no body');
    let encoded='',size=0;const decoder=new TextDecoder();
    for await(const chunk of response.body){combined.throwIfAborted();size+=chunk.byteLength;if(size>2*1024*1024)throw Error('Responses output too large');encoded+=decoder.decode(chunk,{stream:true});}
    const value=JSON.parse(encoded+decoder.decode());combined.throwIfAborted();
    if(value.status!=='completed'||value.error||value.incomplete_details||!Array.isArray(value.output))throw Error('Responses output incomplete; cost may be unknown');
    const toolCalls=[],texts=[];
    for(const item of value.output){
      if(item.type==='function_call'){
        if(typeof item.call_id!=='string'||!item.call_id||typeof item.name!=='string'||!item.name||typeof item.arguments!=='string'||['incomplete','in_progress'].includes(item.status))throw Error('Invalid Responses function call');
        toolCalls.push({id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}});
      }else if(item.type==='message'){
        if(item.role!=='assistant'||item.status!=='completed'||!Array.isArray(item.content))throw Error('Invalid Responses message');
        for(const block of item.content){if(block.type!=='output_text'||typeof block.text!=='string')throw Error('Responses refused or returned unsupported content');texts.push(block.text);}
      }else if(item.type!=='reasoning')throw Error('Unsupported Responses tool output');
    }
    if(toolCalls.length>16||new Set(toolCalls.map(c=>c.id)).size!==toolCalls.length)throw Error('Invalid Responses tool call count');
    const text=redact(texts.join('\n'),[this.apiKey]);if(!text.trim()&&!toolCalls.length)throw Error('Responses returned no usable answer');
    const usage=value.usage;
    if(usage&&!['input_tokens','output_tokens','total_tokens'].every(k=>Number.isInteger(usage[k])&&usage[k]>=0))throw Error('Invalid Responses usage');
    onText(text);
    return {text,toolCalls,responseItems:value.output,requestId:value.id||response.headers.get('x-request-id'),model:value.model||this.model,
      usage:usage?{prompt_tokens:usage.input_tokens,completion_tokens:usage.output_tokens,total_tokens:usage.total_tokens}:null,
      costUsd:usage?(usage.input_tokens*this.inputRate+usage.output_tokens*this.outputRate)/1e6:null};
  }
}
module.exports={ResponsesProvider,inputItems};

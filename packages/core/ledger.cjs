'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {alive,atomic}=require('./ownership.cjs');
const {PACK}=require('./provider-pricing.cjs');
const tokenPart=part=>part?.billingMode===PACK && part.provider==='KeyOneDay' && part.costUsd===null;
const validTokens=n=>Number.isSafeInteger(n)&&n>=0;
const validCharge=(amount,ceiling)=>Number.isFinite(amount)&&amount>=0&&amount<=ceiling+1e-9;
const subtotal=parts=>parts.reduce((sum,p)=>sum+(p.costUsd??0),0);
function comparisonParts(parts,ceiling){
 if(!Array.isArray(parts)||!parts.length||parts.length>4)return;
 // Store only billing metadata, including for providers that failed mid-batch.
 const clean=Array.from(parts,p=>({
  profile:typeof p?.profile==='string'?p.profile:undefined,
  provider:typeof p?.provider==='string'?p.provider:undefined,
  model:typeof p?.model==='string'?p.model:undefined,
  ...(validTokens(p?.tokens)?{tokens:p.tokens}:{}),
  ...(tokenPart(p)?{billingMode:PACK}:{}),
  costUsd:validCharge(p?.costUsd,ceiling)?p.costUsd:null
 }));
 if(!validCharge(subtotal(clean),ceiling))for(const part of clean)part.costUsd=null;
 return clean;
}
class Ledger{
 constructor(limit,{directory,sessionId=crypto.randomUUID()}={}){if(typeof limit!=='number'||!Number.isFinite(limit)||limit<=0||limit>1000)throw Error('Invalid session budget');if(!/^[a-zA-Z0-9-]{1,80}$/.test(sessionId))throw Error('Invalid session identity');this.state={sessionId,limit,spent:0,reserved:0,pending:null,unknown:false,events:[]};this.file=directory?path.join(directory,sessionId+'.json'):null;this.ready=false;this.initializing=null;this.lockOwner=null;}
 async initialize(){if(this.ready)return;if(this.initializing)return this.initializing;this.initializing=(async()=>{if(this.file){await fs.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});await this.reload();try{await fs.stat(this.file+'.lock');this.state.unknown=true;}catch(e){if(e.code!=='ENOENT')throw e;}}})();await this.initializing;this.ready=true;}
 async reload(){if(!this.file)return;try{const stored=JSON.parse(await fs.readFile(this.file,'utf8'));if(stored.sessionId!==this.state.sessionId||!['spent','reserved','limit'].every(k=>Number.isFinite(stored[k])&&stored[k]>=0)||typeof stored.unknown!=='boolean'||!(stored.pending===null||typeof stored.pending==='string')||!Array.isArray(stored.events))throw Error('Invalid stored ledger');this.state={...stored,limit:this.state.limit};if(this.state.pending!==null||this.state.reserved>0)this.state.unknown=true;}catch(e){if(e.code!=='ENOENT')throw e;}}
 async acquire(requestId){if(!this.file)return;const nonce=crypto.randomUUID();let handle;try{handle=await fs.open(this.file+'.lock','wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('Another window or interrupted request owns this budget; resolve unknown cost before retrying');throw e;}try{await handle.writeFile(JSON.stringify({nonce,requestId,pid:process.pid,time:new Date().toISOString()}));await handle.sync();this.lockOwner=nonce;}finally{await handle.close();}}
 async release(){if(!this.file||!this.lockOwner)return;const record=JSON.parse(await fs.readFile(this.file+'.lock','utf8'));if(record.nonce!==this.lockOwner)throw Error('Budget lock identity changed; recovery required');await fs.unlink(this.file+'.lock');this.lockOwner=null;}
 async save(){if(!this.file)return;if(!this.lockOwner)throw Error('Budget writes require exclusive ownership');const temporary=this.file+'.tmp-'+crypto.randomUUID();const handle=await fs.open(temporary,'wx',0o600);try{await handle.writeFile(JSON.stringify(this.state,null,2));await handle.sync();}finally{await handle.close();}await fs.rename(temporary,this.file);}
 async reserve(value,requestId,info){
  const pack=info?.billingMode===PACK;
  if(pack&&(value!==0||info.provider!=='KeyOneDay'))throw Error('Invalid KeyOneDay package reservation');
  await this.initialize();if(this.state.pending!==null&&this.lockOwner)throw Error('Outstanding model request');await this.acquire(requestId);let reserved=false;try{await this.reload();if(typeof requestId!=='string'||!requestId||this.state.events.some(e=>e.requestId===requestId))throw Error('Duplicate or invalid request identity');if(this.state.unknown||this.state.pending!==null)throw Error('Resolve unknown or outstanding model cost before another request');if(!Number.isFinite(value)||value<0||this.state.spent+value>this.state.limit)throw Error('Insufficient session budget');this.state.reserved=value;this.state.pending=requestId;this.state.events.push({type:'model.reserved',requestId,ceilingUsd:value,...(pack?{billingMode:PACK}:{}),...(info?{profile:info.profile,provider:info.provider,model:info.model}:{}),time:new Date().toISOString()});reserved=true;await this.save();}catch(e){if(!reserved)await this.release();throw e;}}
 async settle(value,requestId,usage){
  if(this.state.pending!==requestId||this.state.events.some(e=>e.requestId===requestId&&e.type!=='model.reserved'))throw Error('No matching unsettled request');
  if(this.file&&!this.lockOwner)throw Error('Cannot settle another executor reservation');
  const parts=comparisonParts(usage?.parts,this.state.reserved);
  const details={requestId,time:new Date().toISOString(),...(validTokens(usage?.total_tokens)?{tokens:usage.total_tokens}:{}),...(parts?{parts}:{})};
  const reservation=this.state.events.find(e=>e.requestId===requestId&&e.type==='model.reserved');
  const pack=reservation?.billingMode===PACK && reservation.provider==='KeyOneDay' && this.state.reserved===0;
  // The marker must be present before dispatch. Missing pack counters mean
  // unknown token use, not an outstanding charge against the USD budget.
  if(pack&&(value===null||value===0)&&(usage?.parts===undefined||parts?.every(tokenPart))){
   this.state.pending=null;
   this.state.events.push({type:'model.settled',...details,provider:'KeyOneDay',billingMode:PACK,costUsd:null});
   await this.save();await this.release();
   return;
  }
  const incomplete=pack || (usage?.parts!==undefined&&(!parts||parts.every(tokenPart)||parts.some(p=>p.costUsd===null&&!tokenPart(p))));
  const known=parts?subtotal(parts):0;
  if(!validCharge(value,this.state.reserved)||incomplete||
    (parts&&Math.abs(known-value)>Number.EPSILON*Math.max(known,value)*parts.length)){
   // Keep the whole reservation and lock. Reconciliation posts the full charge once.
   this.state.unknown=true;
   this.state.events.push({type:'model.cost_unknown',...details});
   await this.save();
   if(this.file){
    const lock=JSON.parse(await fs.readFile(this.file+'.lock','utf8'));
    if(lock.nonce!==this.lockOwner)throw Error('Budget lock ownership changed');
    await atomic(this.file+'.lock',{...lock,phase:'terminal_unknown'});
   }
  }else{
   this.state.spent+=value;this.state.reserved=0;this.state.pending=null;
   this.state.events.push({type:'model.settled',...details,costUsd:value});
   await this.save();await this.release();
  }
 }
 async reconciliation(){
  await this.initialize();if(!this.file)return {recoverable:false,reason:'Persistent ledger required'};
  let lock;try{lock=JSON.parse(await fs.readFile(this.file+'.lock','utf8'));}catch(e){if(e.code==='ENOENT')return {recoverable:false,reason:'No outstanding reservation'};throw e;}
  let stored;try{stored=JSON.parse(await fs.readFile(this.file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;stored=this.state;}
  const recoverable=lock.phase==='terminal_unknown'||!alive(lock.pid);
  const parts=stored.events.find(e=>e.requestId===lock.requestId&&e.type==='model.cost_unknown')?.parts;
  return {requestId:lock.requestId,lockNonce:lock.nonce,reserved:stored.reserved,spent:stored.spent,
   ...(parts?.length>1?{partCount:parts.length,knownUsd:subtotal(parts)}:{}),
   recoverable,reason:recoverable?'Confirm actual provider charge':'Request owner is still active'};
 }
 async reconcile({requestId,lockNonce,amountUsd,confirmed,note}={}){
  if(confirmed!==true||typeof note!=='string'||!note.trim()||note.length>500||!Number.isFinite(amountUsd)||amountUsd<0||amountUsd>1000)throw Error('Explicit confirmed charge and note required');
  await this.initialize();if(!this.file)throw Error('Persistent ledger required');let guard;try{guard=await fs.open(this.file+'.reconcile','wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('Reconciliation already in progress');throw e;}
  try{const snapshot=await this.reconciliation();if(!snapshot.recoverable||snapshot.requestId!==requestId||snapshot.lockNonce!==lockNonce)throw Error('Active or changed reservation cannot be reconciled');await this.reload();
   if(this.state.pending===null&&!this.state.events.some(e=>e.requestId===requestId)){this.state.pending=requestId;}if(this.state.pending!==requestId){if(this.state.events.some(e=>e.type==='model.reconciled'&&e.requestId===requestId)){this.lockOwner=lockNonce;await this.release();return this.snapshot();}throw Error('Reservation identity mismatch');}
   this.lockOwner=lockNonce;this.state.spent+=amountUsd;this.state.pending=null;this.state.reserved=0;this.state.unknown=false;this.state.events.push({type:'model.reconciled',requestId,costUsd:amountUsd,note:note.trim(),time:new Date().toISOString()});await this.save();await this.release();return this.snapshot();
  }finally{await guard.close();await fs.unlink(this.file+'.reconcile');}
 }
 snapshot(){return structuredClone(this.state);}
}
module.exports={Ledger};

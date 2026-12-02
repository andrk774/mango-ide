'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createSession}=require('../index.cjs');
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
const good={passed:true,exitCode:0,reason:'exit',truncated:false,log:'all checks passed'};
const bad={passed:false,exitCode:1,reason:'exit',truncated:false,log:'a test failed'};
const call=(name,args,id)=>({id,function:{name,arguments:JSON.stringify(args)}});
const change=content=>({summary:'repair',changes:[{operation:'write',path:'app.py',content,to:null}]});
async function setup(t,steps,options={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-check-currentness-'));
 t.after(async()=>{const resolved=await fs.realpath(root);assert(resolved.startsWith(await fs.realpath(os.tmpdir())));await fs.rm(root,{recursive:true,force:true});});
 await fs.writeFile(path.join(root,'app.py'),'value = 0\n');
 const proposals=new Map(),observed=[];let calls=0;
 const provider={model:'local-fixture-only',ceiling:()=>.01,complete:async()=>{
  const step=steps[calls++];assert(step,'Unexpected extra model call');
  const result=typeof step==='function'?await step({root,calls}):step;
  return {text:result.text||'',toolCalls:result.toolCalls||[],costUsd:.001};
 }};
 const session=createSession({root,provider,apiKey:'synthetic-test-key',budgetUsd:1,trusted:true,mode:'auto',allowApply:true,allowChecks:true,checkLanguage:'python',initialCheck:false,
  onProposal:async p=>{const id='proposal-'+(proposals.size+1);proposals.set(id,p);observed.push(p);return {proposalId:id};},
  onApply:async({proposalId})=>{const p=proposals.get(proposalId);assert(p);const before=await fs.readFile(path.join(root,'app.py'),'utf8');assert.equal(p.bases['app.py'].text,before,'Editor must receive the latest read text');assert.equal(p.bases['app.py'].sha256,hash(before),'Editor must receive the latest disk baseline');await fs.writeFile(path.join(root,'app.py'),p.changes[0].content);return {applied:true};},
  onCheck:async()=>options.check?options.check(root):good,
 });
 return {root,session,observed,get calls(){return calls;}};
}
test('external edit during a successful check cannot mark the new revision verified',async t=>{
 const f=await setup(t,[
  {toolCalls:[call('propose_patch',change('value = 1\n'),'p1')]},
  {toolCalls:[call('apply_patch',{proposalId:'proposal-1'},'a1')]},
  {text:'done'},
 ],{check:async root=>{await fs.writeFile(path.join(root,'app.py'),'external edit while check ran\n');return good;}});
 const result=await f.session.run('repair',['app.py']);
 assert.equal(result.status,'incomplete');assert.equal(result.summary.applied.length,1);assert.equal(f.calls,3);assert.equal(await fs.readFile(path.join(f.root,'app.py'),'utf8'),'external edit while check ran\n');
});
test('external edit after a green check and before the final answer invalidates verified status',async t=>{
 const f=await setup(t,[
  {toolCalls:[call('propose_patch',change('value = 1\n'),'p1')]},
  {toolCalls:[call('apply_patch',{proposalId:'proposal-1'},'a1')]},
  async({root})=>{await fs.writeFile(path.join(root,'app.py'),'external edit after check\n');return {text:'done'};},
 ]);
 const result=await f.session.run('repair',['app.py']);
 assert.equal(result.status,'incomplete');assert.equal(result.summary.applied.length,1);assert.equal(f.calls,3);
});
test('repair after a failed automatic check uses refreshed text and baseline without another model read',async t=>{
 const f=await setup(t,[
  {toolCalls:[call('propose_patch',change('value = 1\n'),'p1')]},
  {toolCalls:[call('apply_patch',{proposalId:'proposal-1'},'a1')]},
  {toolCalls:[call('propose_patch',change('value = 2\n'),'p2')]},
  {toolCalls:[call('apply_patch',{proposalId:'proposal-2'},'a2')]},
 ],{check:async root=>(await fs.readFile(path.join(root,'app.py'),'utf8'))==='value = 2\n'?good:bad});
 const result=await f.session.run('repair',['app.py']);
 assert.equal(result.status,'verified');assert.equal(result.reason,'call_limit');assert.equal(f.calls,4);assert.equal(result.summary.applied.length,2);assert.equal(f.observed[1].bases['app.py'].text,'value = 1\n');assert.equal(await fs.readFile(path.join(f.root,'app.py'),'utf8'),'value = 2\n');
});

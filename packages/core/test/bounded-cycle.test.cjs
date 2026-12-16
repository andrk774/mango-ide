'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createSession}=require('../index.cjs');
const change={summary:'fix',changes:[{operation:'write',path:'app.py',content:'answer = 2\n',to:null}]};
const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const good={passed:true,exitCode:0,reason:'exit',truncated:false,log:'passed'},bad={...good,passed:false,exitCode:1,log:'expected 2, got 1'};
async function fixture(t,sequence,extra={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-cycle-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.writeFile(path.join(root,'app.py'),'answer = 1\n');
 let count=0;const requests=[],checks=[];
 const provider={model:'test-only',ceiling:()=>.01,complete:async messages=>{requests.push(structuredClone(messages));const calls=sequence[count++];assert(calls!==undefined,'Unexpected extra model call');return {text:calls.length?'':'done',toolCalls:calls,costUsd:.001};}};
 const session=createSession({root,provider,budgetUsd:1,trusted:true,mode:'auto',allowApply:true,allowChecks:true,checkLanguage:'python',onProposal:async()=>({proposalId:'p'}),onApply:async()=>{await fs.writeFile(path.join(root,'app.py'),'answer = 2\n');return {applied:true};},onCheck:async()=>{const changed=(await fs.readFile(path.join(root,'app.py'),'utf8')).includes('2');checks.push(changed);return changed?good:bad;},...extra});
 return {session,root,requests,checks};
}
test('baseline context and remaining-call plan lead to apply plus checks without an extra tool request',async t=>{
 const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[]]);
 const result=await f.session.run('fix',['app.py']);
 assert.equal(result.status,'verified');assert.equal(result.steps,3);assert.deepEqual(f.checks,[false,true]);
 assert.equal(f.requests[0].at(-1).role,'user');assert.equal(f.requests[2].at(-1).role,'tool');
 assert.match(f.requests[0][1].content,/expected 2, got 1/);assert.match(f.requests[0][0].content,/4 calls remain/);assert.match(f.requests[2][0].content,/2 calls remain/);
 assert(f.requests[2].some(m=>m.role==='tool'&&m.content.includes('"exitCode":0')));
});
test('fourth call can apply and verify, with no fifth model request',async t=>{
 const f=await fixture(t,[[call('read_file',{path:'app.py'},'r1')],[call('read_file',{path:'app.py'},'r2')],[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')]]);
 const result=await f.session.run('fix',['app.py']);assert.equal(result.status,'verified');assert.equal(result.reason,'call_limit');assert.equal(result.steps,4);assert.equal(f.requests.length,4);assert.equal(result.summary.applied.length,1);
});
test('Review proposes but never automatically applies or runs checks',async t=>{
 let applies=0;const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[]],{mode:'review',allowApply:false,onApply:async()=>{applies++;return {applied:true};}});
 const result=await f.session.run('fix',['app.py']);assert.equal(result.status,'proposed');assert.equal(applies,0);assert.deepEqual(f.checks,[]);assert.match(result.summary.toolErrors[0].message,/Review/);assert.equal(await fs.readFile(path.join(f.root,'app.py'),'utf8'),'answer = 1\n');
});
test('failed or truncated checks cannot be represented as verified success',async t=>{
 for(const result of [bad,{...good,truncated:true}]){const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[]],{onCheck:async()=>result});const output=await f.session.run('fix',['app.py']);assert.equal(output.status,'incomplete');assert.equal(output.summary.applied.length,1);}
});
test('Stop during automatic checks retains applied status and prevents further calls',async t=>{
 let ready,release;const started=new Promise(r=>ready=r);const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[]],{initialCheck:false,onCheck:()=>{ready();return new Promise(r=>release=r);}});
 const running=f.session.run('fix',['app.py']);await started;f.session.cancel();release(good);await assert.rejects(running,e=>e.outcome.status==='stopped'&&e.outcome.summary.applied.length===1);assert.equal(f.requests.length,2);
});
test('editor rejection does not consume proposal or claim an applied revision',async t=>{
 const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[]],{onApply:async()=>({applied:false})});const result=await f.session.run('fix',['app.py']);assert.equal(result.status,'proposed');assert.deepEqual(result.summary.applied,[]);assert.equal(f.checks.length,1);assert.equal(f.session.revision,0);
});
test('a later failed revision invalidates earlier successful checks',async t=>{
 let revision=0;const f=await fixture(t,[[call('propose_patch',change,'p1')],[call('apply_patch',{proposalId:'p'},'a1')],[call('propose_patch',change,'p2')],[call('apply_patch',{proposalId:'p'},'a2')]],{onApply:async()=>{revision++;return {applied:true};},onCheck:async()=>revision===1?good:bad});const result=await f.session.run('fix',['app.py']);assert.equal(result.status,'incomplete');assert.equal(result.steps,4);assert.equal(result.summary.applied.length,2);
});
test('combined Auto operation preserves proposal, application, check and read-back evidence',async t=>{
 const f=await fixture(t,[[call('propose_apply_check',change,'combined')],[]]);const result=await f.session.run('fix',['app.py']);assert.equal(result.status,'verified');assert.equal(result.steps,2);assert.equal(result.summary.proposed.length,1);assert.equal(result.summary.applied.length,1);assert.deepEqual(f.checks,[false,true]);assert(f.requests[1].some(m=>m.role==='tool'&&m.content.includes('answer = 2')));
});
test('combined action cannot bypass Review or denied check permission',async t=>{
 for(const permissions of [{mode:'review'},{allowChecks:false}]){const f=await fixture(t,[],permissions);await assert.rejects(f.session.invoke('propose_apply_check',change,'combined'),/requires Auto/);assert.equal(await fs.readFile(path.join(f.root,'app.py'),'utf8'),'answer = 1\n');assert.equal(f.session.proposals.size,0);}
});

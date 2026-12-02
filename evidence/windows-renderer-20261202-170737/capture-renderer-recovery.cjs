'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const [work,out,phase]=process.argv.slice(2);
async function main(){
 assert(['initial','recovered'].includes(phase));
 const report={phase,startedAt:new Date().toISOString(),apiRequests:0,status:'RUNNING',scope:'Own loopback CDP browser, exact workbench target, actual renderer crash and normal native reopen'};
 let socket;const pending=new Map(),contexts=[];let sequence=0;
 try{
  let endpoint,ready;
  for(let i=0;i<60;i++){
   const log=fs.existsSync(path.join(work,'stderr.log'))?fs.readFileSync(path.join(work,'stderr.log'),'utf8'):'';
   endpoint=log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/)?.[1];
   const readyFile=path.join(work,phase+'-ready.json');
   if(endpoint&&fs.existsSync(readyFile)){ready=JSON.parse(fs.readFileSync(readyFile,'utf8'));break;}
   await wait(1000);
  }
  assert(endpoint,'Own loopback endpoint missing');assert(ready,'Normal application probe did not activate');assert.equal(ready.status,'PASS',ready.error);
  report.document=ready.document;fs.copyFileSync(path.join(work,phase+'-ready.json'),path.join(out,phase+'-document.json'));
  socket=new WebSocket(endpoint);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.executionContextCreated')contexts.push({sessionId:m.sessionId,context:m.params.context});else if(m.method==='Inspector.targetCrashed'||m.method==='Target.targetCrashed')report.crashEvent=m.method;});
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,sessionId}));});
  await wait(1500);
  const targets=(await call('Target.getTargets')).targetInfos;
  const workbenches=targets.filter(t=>t.type==='page'&&t.url.startsWith('vscode-file:')&&t.url.includes('/workbench/'));
  assert.equal(workbenches.length,1,'Expected exactly one isolated workbench');
  const workbench=workbenches[0],sessions=[];
  for(const target of targets.filter(t=>['page','iframe'].includes(t.type))){const {sessionId}=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true});sessions.push({sessionId,targetId:target.targetId});await call('Runtime.enable',{},sessionId);}
  await wait(1000);
  const visible=[];
  for(const item of contexts){try{const result=await call('Runtime.evaluate',{contextId:item.context.id,returnByValue:true,expression:"(()=>{const p=document.getElementById('prompt'),s=document.getElementById('state'),e=document.getElementById('panel-error');return {promptVisible:!!p&&p.getBoundingClientRect().width>0&&p.getBoundingClientRect().height>0,state:s?.textContent,errorVisible:!!e&&!e.hidden,brand:document.querySelector('.brand')?.textContent};})()"},item.sessionId);if(result.result.value?.promptVisible)visible.push(result.result.value);}catch{}}
  assert.equal(visible.length,1,'Mango panel must be visibly rendered');assert.match(visible[0].brand,/mango/);assert(visible[0].state);assert.equal(visible[0].errorVisible,false);report.panel=visible[0];
  const session=sessions.find(s=>s.targetId===workbench.targetId);assert(session);
  report.target={id:workbench.targetId,type:workbench.type,url:workbench.url};
  const screenshot=await call('Page.captureScreenshot',{format:'png'},session.sessionId);report.screenshot=phase+'-window.png';fs.writeFileSync(path.join(out,report.screenshot),Buffer.from(screenshot.data,'base64'));
  if(phase==='initial'){
   fs.writeFileSync(path.join(work,'crash-requested'),'Explicit test crash of isolated workbench\n');
   report.crashRequestedAt=new Date().toISOString();
   const result=call('Page.crash',{},session.sessionId).then(()=>({acknowledged:true}),error=>({error:error.message}));
   report.crashCommandResult=await Promise.race([result,wait(4000).then(()=>({awaitingNativeDialog:true}))]);
   report.status='CRASH_REQUESTED';
  }else{report.status='PASS';fs.writeFileSync(path.join(work,'stop'),'stop');}
 }catch(error){report.status='FAIL';report.error=error.stack;throw error;}
 finally{for(const p of pending.values())clearTimeout(p.timer);socket?.close();report.completedAt=new Date().toISOString();fs.writeFileSync(path.join(out,phase+'.json'),JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify({phase,status:report.status}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

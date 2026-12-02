'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const [work,out]=process.argv.slice(2),wait=ms=>new Promise(r=>setTimeout(r,ms)),hash=s=>crypto.createHash('sha256').update(s).digest('hex');
async function main(){
 const report={status:'RUNNING',startedAt:new Date().toISOString(),apiRequests:0,scope:'Mango regression only, normal isolated final ZIP; actual editor tab clicks and shortcut routing through CDP. Draft retention is mandatory in every cycle.',cycles:[]};
 const save=()=>fs.writeFileSync(path.join(out,'cycles.json'),JSON.stringify(report,null,2)+'\n');save();
 let socket;const pending=new Map(),contexts=[];let sequence=0;
 try{
  let endpoint;
  for(let i=0;i<60;i++){const log=fs.existsSync(path.join(work,'stderr.log'))?fs.readFileSync(path.join(work,'stderr.log'),'utf8'):'';endpoint=log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/)?.[1];if(endpoint&&fs.existsSync(path.join(work,'ready.json')))break;await wait(1000);}
  assert(endpoint&&fs.existsSync(path.join(work,'ready.json')),'Isolated app did not initialize');
  const ready=JSON.parse(fs.readFileSync(path.join(work,'ready.json'),'utf8'));assert.equal(ready.status,'PASS',ready.error);
  socket=new WebSocket(endpoint);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.executionContextCreated')contexts.push({sessionId:m.sessionId,context:m.params.context});});
  const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,sessionId}));});
  const evaluate=async(expression,sessionId,contextId)=>(await call('Runtime.evaluate',{expression,returnByValue:true,...(contextId?{contextId}:{})},sessionId)).result.value;
  const targets=(await call('Target.getTargets')).targetInfos,workbenches=targets.filter(t=>t.type==='page'&&t.url.startsWith('vscode-file:')&&t.url.includes('/workbench/'));
  assert.equal(workbenches.length,1,'One isolated workbench required');
  const {sessionId:workbench}=await call('Target.attachToTarget',{targetId:workbenches[0].targetId,flatten:true});
  const key=async(name,code,vk,modifiers)=>{await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:name,code,windowsVirtualKeyCode:vk,modifiers},workbench);await call('Input.dispatchKeyEvent',{type:'keyUp',key:name,code,windowsVirtualKeyCode:vk,modifiers:0},workbench);};
  const tab=async name=>{
   const expression=`(()=>{const tabs=[...document.querySelectorAll('.tab')];const tab=tabs.find(e=>e.querySelector('.label-name')?.textContent===${JSON.stringify(name)});if(!tab)return {available:tabs.map(e=>({text:e.textContent,label:e.getAttribute('aria-label')}))};const r=tab.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height};})()`;
   const location=await evaluate(expression,workbench);assert(location?.width>0&&location.height>0,'Actual file tab not found: '+name+' '+JSON.stringify(location));
   await call('Input.dispatchMouseEvent',{type:'mousePressed',x:location.x,y:location.y,button:'left',clickCount:1},workbench);await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:location.x,y:location.y,button:'left',clickCount:1},workbench);
   for(let i=0;i<20;i++){const selected=await evaluate("[...document.querySelectorAll('.tab')].filter(e=>e.classList.contains('active')||e.getAttribute('aria-selected')==='true').map(e=>e.querySelector('.label-name')?.textContent)",workbench);if(selected?.includes(name))return {name,selected};await wait(100);}
   throw Error('Clicked tab was not selected: '+name);
  };
  const sidebar=()=>evaluate("document.querySelector('.part.sidebar')?.getBoundingClientRect().width||0",workbench);
  async function panel(){
   for(let attempt=0;attempt<20;attempt++){
    const localSessions=[];
    try{
     const infos=(await call('Target.getTargets')).targetInfos.filter(t=>['page','iframe'].includes(t.type));
     for(const target of infos){const {sessionId}=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true});localSessions.push(sessionId);await call('Runtime.enable',{},sessionId);}
     await wait(100);
     for(const c of contexts.filter(c=>localSessions.includes(c.sessionId))){try{const value=await evaluate("(()=>{const p=document.getElementById('prompt'),s=document.getElementById('state'),e=document.getElementById('panel-error');return {visible:!!p&&p.getBoundingClientRect().width>0&&p.getBoundingClientRect().height>0,state:s?.textContent,errorVisible:!!e&&!e.hidden,brand:document.querySelector('.brand')?.textContent,draft:p?.value,context:document.getElementById('context')?.textContent,mode:document.getElementById('mode')?.value};})()",c.sessionId,c.context.id);if(value?.visible&&value.state&&value.brand?.includes('mango'))return {value,sessionId:c.sessionId,contextId:c.context.id,dispose:async()=>{for(const id of localSessions)await call('Target.detachFromTarget',{sessionId:id}).catch(()=>{});}};}catch{}}
    }catch{}
    for(const id of localSessions)await call('Target.detachFromTarget',{sessionId:id}).catch(()=>{});
    await wait(200);
   }
   throw Error('Visible nonblank Mango panel not found after tab/sidebar switching');
  }
  await wait(1000);const initial=await panel();assert.equal(initial.value.errorVisible,false);
  const draft='Unsent Mango tab-switch regression draft; no model request.';
  await evaluate("document.getElementById('prompt').focus()",initial.sessionId,initial.contextId);await call('Input.insertText',{text:draft},initial.sessionId);
  assert.equal(await evaluate("document.getElementById('prompt').value",initial.sessionId,initial.contextId),draft,'Draft keyboard input failed');
  report.initialDraftSha256=hash(draft);await initial.dispose();
  for(let cycle=1;cycle<=20;cycle++){
   const row={cycle,startedAt:new Date().toISOString(),status:'RUNNING'};report.cycles.push(row);save();
   row.firstTab=await tab(cycle%2?'tab-a.txt':'tab-b.txt');assert(await sidebar()>0,'Sidebar was not visible before hide');
   await key('b','KeyB',66,2);for(let n=0;n<20&&await sidebar()>0;n++)await wait(100);row.hiddenSidebarWidth=await sidebar();assert.equal(row.hiddenSidebarWidth,0,'Ctrl+B did not hide Mango sidebar');
   row.secondTab=await tab(cycle%2?'tab-b.txt':'tab-a.txt');
   await key('m','KeyM',77,3);for(let n=0;n<20&&await sidebar()===0;n++)await wait(100);row.visibleSidebarWidth=await sidebar();assert(row.visibleSidebarWidth>0,'Ctrl+Alt+M did not reopen Mango');
   const visible=await panel();assert.equal(visible.value.errorVisible,false,'Mango error panel appeared after switching');assert.notEqual(visible.value.state,'Загрузка помощника…','Mango bootstrap remained loading');
   row.panel={visible:visible.value.visible,state:visible.value.state,brand:visible.value.brand,context:visible.value.context,mode:visible.value.mode};row.draft={retained:visible.value.draft===draft,length:visible.value.draft.length,sha256:hash(visible.value.draft)};await visible.dispose();
   const screenshot=await call('Page.captureScreenshot',{format:'png'},workbench);row.screenshot='cycle-'+String(cycle).padStart(2,'0')+'.png';fs.writeFileSync(path.join(out,row.screenshot),Buffer.from(screenshot.data,'base64'));
   assert(row.draft.retained,'Unsent draft lost after hide/show at cycle '+cycle);
   row.status='PASS';row.completedAt=new Date().toISOString();save();
  }
  report.visiblePanel={status:'PASS',passed:20,total:20};report.draftObservation={allCyclesRetained:report.cycles.every(c=>c.draft.retained),firstLossCycle:report.cycles.find(c=>!c.draft.retained)?.cycle||null,retainedCycles:report.cycles.filter(c=>c.draft.retained).length,total:20,note:'All 20 cycles must preserve the exact unsent draft.'};
  for(const [name,text]of Object.entries({'tab-a.txt':'alpha saved file\n','tab-b.txt':'beta saved file\n'}))assert.equal(fs.readFileSync(path.join(work,'project',name),'utf8'),text);
  report.diskFilesUnchanged=true;report.status='PASS';
 }catch(error){report.status='FAIL';report.error=error.stack;throw error;}
 finally{for(const p of pending.values())clearTimeout(p.timer);socket?.close();report.completedAt=new Date().toISOString();save();fs.writeFileSync(path.join(work,'stop'),'stop');}
 console.log(JSON.stringify({status:report.status,visiblePanel:report.visiblePanel,draftObservation:report.draftObservation}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

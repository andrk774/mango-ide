'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const [work,out,phase='initial']=process.argv.slice(2);
async function main(){
 let endpoint;
 for(let n=0;n<90;n++){const log=fs.existsSync(path.join(work,'stderr.log'))?fs.readFileSync(path.join(work,'stderr.log'),'utf8'):'';endpoint=log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/)?.[1];if(endpoint&&fs.existsSync(path.join(work,'ready.json')))break;await wait(1000);}
 assert(endpoint,'Loopback DevTools endpoint missing');
 const socket=new WebSocket(endpoint),pending=new Map(),contexts=[];let seq=0;
 await new Promise((r,j)=>{socket.addEventListener('open',r,{once:true});socket.addEventListener('error',j,{once:true});});
 socket.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.executionContextCreated')contexts.push({sessionId:m.sessionId,context:m.params.context});});
 function call(method,params={},sessionId){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,sessionId}));});}
 const report={phase,startedAt:new Date().toISOString(),scope:'Actual packaged workbench and Mango webview via loopback CDP; no model key or paid requests',contexts:[],screenshots:[]};
 try{
  await wait(phase==='asset-error'?6500:1500);
  const {targetInfos}=await call('Target.getTargets');
  const pages=targetInfos.filter(t=>['page','iframe'].includes(t.type));
  const sessions=[];
  for(const target of pages){const {sessionId}=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true});sessions.push({sessionId,target});await call('Runtime.enable',{},sessionId);}
  await wait(1000);
  for(const item of contexts){
   try{const result=await call('Runtime.evaluate',{contextId:item.context.id,returnByValue:true,expression:`(()=>{const p=document.getElementById('prompt'),s=document.getElementById('state'),e=document.getElementById('panel-error');return {title:document.title,url:location.protocol,bodyLength:document.body?.innerText.length||0,isMango:!!p&&!!s,state:s?.textContent,promptVisible:!!p&&p.getBoundingClientRect().width>0&&p.getBoundingClientRect().height>0,brand:document.querySelector('.brand')?.textContent,mode:document.getElementById('mode')?.value,errorVisible:!!e&&!e.hidden,errorText:e?.innerText};})()`},item.sessionId);if(result.result.value)report.contexts.push({...result.result.value,contextId:item.context.id,sessionId:item.sessionId});}catch(error){report.contexts.push({error:error.message});}
  }
  const panel=report.contexts.find(c=>c.isMango&&c.promptVisible);
  assert(panel,'Visible Mango prompt was not found in actual rendered contexts');
  assert.match(panel.brand,/mango/i);assert(panel.state,'Panel state must not remain empty');assert.equal(panel.mode,'review');
  if(phase==='asset-error'){assert(panel.errorVisible);assert.match(panel.errorText,/Повторить загрузку/);}else assert(!panel.errorVisible);
  const workbench=sessions.find(s=>s.target.url.includes('workbench'))||sessions.find(s=>s.target.type==='page');assert(workbench);
  const language=await call('Runtime.evaluate',{returnByValue:true,expression:`({
    lang:document.documentElement.lang,
    russianLabels:Array.from(document.querySelectorAll('.monaco-workbench [aria-label], .menubar-menu-title'))
      .map(el=>el.getAttribute('aria-label')||el.textContent)
      .filter(label=>/Проводник|Файл|Правка|Вид|Поиск|Терминал|Справка|Управление|Учетные записи|Расширения/i.test(label))
      .slice(0,12)
  })`},workbench.sessionId);
  report.localization=language.result.value;
  if(process.env.MANGO_VERIFY_RUSSIAN==='1'){
    assert(report.localization.russianLabels.length,'Russian workbench labels missing');
    console.log('PASS: rendered Russian workbench', JSON.stringify(report.localization));
  }
  if(phase==='initial'){
   const keys=[];
   const key=async(name,code,vk,modifiers=0)=>{await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:name,code,windowsVirtualKeyCode:vk,modifiers},workbench.sessionId);await call('Input.dispatchKeyEvent',{type:'keyUp',key:name,code,windowsVirtualKeyCode:vk,modifiers:0},workbench.sessionId);keys.push({key:name,code,modifiers});};
   await call('Page.bringToFront',{},workbench.sessionId);
   await key('p','KeyP',80,2);await wait(350);
   await call('Input.insertText',{text:'keyboard-Юникод.txt'},workbench.sessionId);await wait(900);
   await key('Enter','Enter',13);await wait(800);
   await key('a','KeyA',65,2);await call('Input.insertText',{text:'Проверка клавиатуры\n'},workbench.sessionId);await key('s','KeyS',83,2);
   const file=path.join(work,'project/keyboard-Юникод.txt');
   for(let n=0;n<30&&fs.readFileSync(file,'utf8')!=='Проверка клавиатуры\n';n++)await wait(100);
   assert.equal(fs.readFileSync(file,'utf8'),'Проверка клавиатуры\n','Ctrl+P / typing / Ctrl+S did not save selected file');
   // Chromium insertText can produce separate editor undo stops for text and LF.
   // Exercise each real undo step rather than assuming a single browser event.
   let undoSteps=0;
   while(fs.readFileSync(file,'utf8')!=='original\n'&&undoSteps<3){await key('z','KeyZ',90,2);await key('s','KeyS',83,2);await wait(500);undoSteps++;}
   assert.equal(fs.readFileSync(file,'utf8'),'original\n');
   await key('b','KeyB',66,2);await wait(400);
   const hidden=await call('Runtime.evaluate',{returnByValue:true,expression:"document.querySelector('.part.sidebar')?.getBoundingClientRect().width||0"},workbench.sessionId);
   assert.equal(hidden.result.value,0,'Ctrl+B did not hide sidebar before Mango hotkey test');
   await key('m','KeyM',77,3);await wait(900);
   const focus=await call('Runtime.evaluate',{returnByValue:true,expression:"document.querySelector('.part.sidebar')?.getBoundingClientRect().width||0"},workbench.sessionId);
   assert(focus.result.value>0,'Ctrl+Alt+M did not reveal Mango sidebar');
   report.keyboard={status:'PASS',method:'Chromium Input.dispatchKeyEvent to isolated workbench (actual keybinding routing)',keys,undoSteps,checks:['Ctrl+P Unicode filename','typing through editor input','Ctrl+S disk save','Ctrl+Z preserves original','Ctrl+B hides sidebar then Ctrl+Alt+M reopens Mango']};
  }
  const shot=await call('Page.captureScreenshot',{format:'png'},workbench.sessionId);
  const filename=phase+'-window.png';fs.writeFileSync(path.join(out,filename),Buffer.from(shot.data,'base64'));report.screenshots.push(filename);
  if(phase==='initial' && process.env.MANGO_VERIFY_RUSSIAN==='1'){
   // The observer is an installed extension. Explicit @popular uses the same
   // empty-text pager as the Popular view shown on a clean profile.
   const ui=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true},workbench.sessionId)).result.value;
   const press=async (key,code,vk,modifiers)=>{
    await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:vk,modifiers},workbench.sessionId);
    await call('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,modifiers:0},workbench.sessionId);
   };
   const gallery=report.gallery=[];
   try{
    await press('x','KeyX',88,10);
    const focused="!!document.activeElement?.closest('.extensions-search-container') || !!document.querySelector('.extensions-search-container .monaco-editor.focused')";
    for(let n=0;n<50&&!await ui(focused);n++)await wait(200);
    assert(await ui(focused),'Extensions search did not receive focus');
    for(const [query,file] of [['@popular','popular.png'],['prettier','text-search.png']]){
     const item={query,status:'WAITING'};
     gallery.push(item);
     assert(await ui(focused),'Lost Extensions search focus');
     await press('a','KeyA',65,2);
     await call('Input.insertText',{text:query},workbench.sessionId);
     await wait(1200);
     for(let n=0;n<90;n++){
      const state=await ui(`(()=>{
       const visible=selector=>Array.from(document.querySelectorAll('.part.sidebar '+selector)).filter(el=>el.getClientRects().length);
       const rows=visible('.extensions-list [data-extension-id]').filter(el=>el.querySelector('.extension-list-item .name')?.textContent);
       return {ids:rows.map(el=>el.dataset.extensionId.toLowerCase()).filter(id=>id!=='mango-test.panel-observer'),
        crashed:visible('.message-container').some(el=>/extensionId|Cannot read properties/i.test(el.innerText))};
      })()`);
      assert(!state.crashed,'Extensions gallery failed while reading extensionId');
      item.ids=state.ids.slice(0,12);
      if(query==='@popular'?state.ids.length>=2:state.ids.some(id=>id.includes('prettier')) && state.ids[0]!==gallery[0].ids[0]){
       item.status='PASS';
       break;
      }
      await wait(500);
     }
     const image=await call('Page.captureScreenshot',{format:'png'},workbench.sessionId);
     fs.writeFileSync(path.join(out,file),Buffer.from(image.data,'base64'));
     report.screenshots.push(file);
     assert.equal(item.status,'PASS','No matching gallery results for '+query);
     console.log('PASS gallery UI',JSON.stringify(item));
    }
   }finally{
    await press('m','KeyM',77,3);
    await wait(500);
   }
  }
  if(phase==='asset-error'){
   const asset=path.join(work,'app/resources/app/extensions/mango/media/panel.js');
   assert(!fs.existsSync(asset),'Fault was not active');fs.renameSync(asset+'.probe-disabled',asset);
   await call('Runtime.evaluate',{contextId:panel.contextId,expression:"document.getElementById('panel-retry').click()"},panel.sessionId);
   report.recovery='Asset restored; explicit retry button clicked. Recovery checked by next capture.';
  }
  report.status='PASS';
 }catch(error){report.status='FAIL';report.error=error.message;throw error;}
 finally{report.completedAt=new Date().toISOString();fs.writeFileSync(path.join(out,phase+'.json'),JSON.stringify(report,null,2)+'\n');socket.close();if(phase!=='asset-error'||report.status!=='PASS')fs.writeFileSync(path.join(work,'stop'),'stop');}
 console.log(JSON.stringify({phase,status:report.status,screenshots:report.screenshots}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

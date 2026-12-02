'use strict';
// Loaded by the final Mango executable in an isolated extension-test workspace.
// Live calls use the existing shared acceptance ledger; no key is written here.
const vscode=require('vscode'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.run=async function(){
 const root=vscode.workspace.workspaceFolders[0].uri.fsPath,state=process.env.MANGO_NATIVE_AI_STATE,reportFile=process.env.MANGO_NATIVE_AI_REPORT,phase=process.env.MANGO_NATIVE_AI_PHASE||'live';
 assert(state&&reportFile,'Native AI evidence paths required');
 const report={startedAt:new Date().toISOString(),phase,appName:vscode.env.appName,appRoot:vscode.env.appRoot,executable:process.execPath,version:vscode.version,results:[],requests:[],scope:'Actual packaged Assistant, real documents and webview DOM; live provider for TS/Python Auto, Python Review, and Stop immediately after a real response with known usage. In-flight Stop and interruption recovery are explicitly synthetic; no unknown-charge paid interruption is induced.'};
 let assistant,panel,key='';
 const check=async(name,fn)=>{await fn();report.results.push({name,status:'PASS'});};
 try{
  const extension=vscode.extensions.getExtension('mango.mango-assistant');assert(extension);await extension.activate();
  assert(!path.relative(path.join(vscode.env.appRoot,'extensions'),extension.extensionPath).startsWith('..'),'Expected bundled extension');
  report.extensionPath=extension.extensionPath;
  const {Assistant}=require(path.join(extension.extensionPath,'extension.js')),core=require(path.join(extension.extensionPath,'core/index.cjs'));
  if(phase==='restore'){
   assistant=new Assistant({globalStorageUri:vscode.Uri.file(state)});await assistant.restorePromise;
   await check('restart_restores_history_without_auto_resume',async()=>{assert.equal(assistant.running,false);assert.equal(assistant.session,null);assert.match(assistant.state,/прервана/);assert(assistant.messages.some(m=>m.text==='native-restart-marker'));assert.equal(assistant.lastOutcome?.status,'stopped');});
   const restored=JSON.parse(await fs.readFile(path.join(state,'ledger-before-restart.json'),'utf8'));
   const ledger=JSON.parse(await fs.readFile(path.join(process.env.MANGO_NATIVE_AI_LEDGER,'openai-acceptance.json'),'utf8'));
   await check('restart_preserves_shared_budget',async()=>{assert.equal(ledger.spent,restored.spent);assert.equal(ledger.unknown,restored.unknown);assert.equal(ledger.pending,null);});
   return;
  }
  key=process.env.MANGO_TEST_OPENAI_KEY;assert(key,'Live native smoke requires local DPAPI key');
  const settings=JSON.parse((await fs.readFile(process.env.MANGO_NATIVE_AI_CONFIG,'utf8')).replace(/^\uFEFF/,''));
  assert.equal(settings.budgetUsd,1,'Native smoke must retain the user-approved total budget');
  const config=vscode.workspace.getConfiguration('mango');
  for(const [name,value] of Object.entries({model:settings.model,endpoint:'https://api.openai.com/v1',budget:settings.budgetUsd,inputPrice:settings.inputUsdPerMillion,outputPrice:settings.outputUsdPerMillion,dockerPath:process.env.DOCKER_BIN,pythonImage:'python@sha256:593bd06efe90efa80dc4eee3948be7c0fde4134606dd40d8dd8dbcade98e669c',typescriptImage:'node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f',pythonCheck:['python','-m','unittest','-v'],typescriptCheck:['node','--test','test_total.ts']}))await config.update(name,value,vscode.ConfigurationTarget.Global);
  const excluded='EXCLUDED_NATIVE_'+crypto.randomUUID();await fs.writeFile(path.join(root,'.env'),excluded);
  const subscriptions=[];assistant=new Assistant({globalStorageUri:vscode.Uri.file(state),extensionUri:extension.extensionUri,subscriptions});await assistant.restorePromise;assistant.key=key;
  let ui={};const domSnapshots=[];
  panel=vscode.window.createWebviewPanel('mango-native-ai','Mango AI · native verification',vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true});
  const actual=panel.webview;
  actual.onDidReceiveMessage(message=>{if(message?.nativeMangoProbe){ui=message;if(domSnapshots.length<1000)domSnapshots.push({...message,at:Date.now()});}});
  // Instrument this isolated test panel only, retaining the actual packaged panel.js renderer.
  const view={webview:{get options(){return actual.options;},set options(v){actual.options=v;},get cspSource(){return actual.cspSource;},asWebviewUri:uri=>actual.asWebviewUri(uri),postMessage:m=>actual.postMessage(m),onDidReceiveMessage:callback=>actual.onDidReceiveMessage(m=>{if(!m?.nativeMangoProbe)callback(m);}),set html(value){const nonce=value.match(/<script nonce="([^"]+)"/)[1];const probe=`<script nonce="${nonce}">(()=>{const api=acquireVsCodeApi();window.acquireVsCodeApi=()=>api;setInterval(()=>api.postMessage({nativeMangoProbe:true,state:document.getElementById('state')?.textContent||'',messages:document.getElementById('messages')?.textContent||'',outcome:document.getElementById('outcome')?.textContent||'',context:document.getElementById('context')?.textContent||'',progress:document.getElementById('progress')?.textContent||''}),100);})();</script>`;actual.html=value.replace('<body>','<body>'+probe);}}};
  assistant.resolveWebviewView(view);
  const actualFactory=core.createSession;
  let currentCase='',dirtyMarker='',stopAfterRealResponse=false;
  assistant.core=()=>({...core,createSession:options=>{
   const provider=new core.OpenAIProvider({...options,fetch:async(url,init)=>{
    assert(!init.body.includes(excluded),'Excluded marker leaked');assert(!init.body.includes(key),'Credential leaked into context');
    const entry={case:currentCase,at:new Date().toISOString(),contextSha256:hash(init.body),excludedMarkerAbsent:true,dirtyMarkerPresent:init.body.includes(dirtyMarker)};report.requests.push(entry);
    const response=await fetch(url,init);entry.httpStatus=response.status;entry.responseChunks=0;entry.responseBytes=0;
    if(!response.body)return response;
    const stream=response.body.pipeThrough(new TransformStream({transform(chunk,controller){entry.responseChunks++;entry.responseBytes+=chunk.byteLength;controller.enqueue(chunk);}}));
    return new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
   }});
   const complete=provider.complete.bind(provider);provider.complete=async(messages,tools,options)=>{let textEvents=0;const response=await complete(messages,tools,{...options,onText:text=>{textEvents++;options.onText?.(text);}});Object.assign(report.requests.at(-1),{requestId:response.requestId,usage:response.usage,estimatedCostUsd:response.costUsd,textEvents});if(stopAfterRealResponse){stopAfterRealResponse=false;assistant.stop();}return response;};
   return actualFactory({...options,provider,sessionId:'openai-acceptance',historyDirectory:process.env.MANGO_NATIVE_AI_LEDGER});
  }});
  const setDocument=async(file,text)=>{await fs.writeFile(path.join(root,file),text);const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root,file)));const edit=new vscode.WorkspaceEdit();edit.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),text);assert(await vscode.workspace.applyEdit(edit));await doc.save();await vscode.window.showTextDocument(doc,{viewColumn:vscode.ViewColumn.One});return doc;};
  const dirty=async(doc,marker)=>{const edit=new vscode.WorkspaceEdit();edit.insert(doc.uri,new vscode.Position(0,0),(doc.fileName.endsWith('.py')?'# ':'// ')+marker+'\n');assert(await vscode.workspace.applyEdit(edit));return doc.getText();};
  for(const language of ['typescript','python']){
   const ext=language==='python'?'py':'ts';currentCase=language+'-auto';dirtyMarker='DIRTY_NATIVE_'+crypto.randomUUID();
   const source=language==='python'?'def total(value):\n    return value - 1\n':'export function total(value: number) { return value - 1; }\n';
   const testFile=language==='python'?'test_total.py':'test_total.ts';
   await fs.writeFile(path.join(root,testFile),language==='python'?"import unittest\nfrom total import total\nclass TotalTest(unittest.TestCase):\n    def test_double(self):\n        self.assertEqual(total(2), 4)\n        self.assertEqual(total(0), 0)\n        self.assertEqual(total(-3), -6)\n":"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {total} from './total.ts';\ntest('double',()=>{assert.equal(total(2),4);assert.equal(total(0),0);assert.equal(total(-3),-6);});\n");
   const doc=await setDocument('total.'+ext,source),before=await dirty(doc,dirtyMarker),disk=await fs.readFile(doc.uri.fsPath);assistant.mode='auto';
   const snapshotStart=domSnapshots.length;
   const result=await assistant.run('Сначала кратко опиши план, затем исправь total: функция должна удваивать значение. Сохрани комментарии пользователя. Примени исправление и проверь тесты. Тесты не изменяй.');
   report.results.push({name:currentCase+'_outcome',status:result?.status==='verified'?'PASS':'FAIL',outcome:result});
   await check(currentCase+'_dirty_context_sent',async()=>{assert(report.requests.filter(r=>r.case===currentCase).length>0);assert(report.requests.filter(r=>r.case===currentCase).every(r=>r.dirtyMarkerPresent));assert(result?.summary?.checks?.some(c=>c.result?.passed));});
   await wait(500);
   await check(currentCase+'_rendered_webview_outcome',async()=>{assert(ui.context.includes('total.'+ext));assert(ui.outcome.includes('Проверки пройдены'));assert(domSnapshots.slice(snapshotStart).some(s=>s.messages.includes('Mango')&&s.messages.length>50));assert(domSnapshots.slice(snapshotStart).some(s=>s.progress.includes('Осталось запросов')));});
   await check(currentCase+'_apply_preserves_unsaved_disk',async()=>{assert(doc.isDirty);assert.notEqual(doc.getText(),before);assert(doc.getText().includes(dirtyMarker));assert.deepEqual(await fs.readFile(doc.uri.fsPath),disk);});
   await check(currentCase+'_undo_restores_dirty_buffer',async()=>{await assistant.undo();assert.equal(doc.getText(),before);assert(doc.isDirty);assert.deepEqual(await fs.readFile(doc.uri.fsPath),disk);});
   const edit=new vscode.WorkspaceEdit();edit.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),source);assert(await vscode.workspace.applyEdit(edit));await doc.save();
  }
  currentCase='python-review';dirtyMarker='DIRTY_REVIEW_'+crypto.randomUUID();const reviewDoc=await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root,'total.py')));await vscode.window.showTextDocument(reviewDoc,{viewColumn:vscode.ViewColumn.One});const reviewBefore=await dirty(reviewDoc,dirtyMarker),reviewDisk=await fs.readFile(reviewDoc.uri.fsPath);assistant.mode='review';
  const review=await assistant.run('Предложи исправление total, чтобы функция удваивала число. Сохрани комментарии пользователя. Только подготовь предложение для просмотра, не применяй и не запускай проверки.');
  await check('live_review_requires_user_confirmation',async()=>{assert.equal(review?.status,'proposed');assert.equal(reviewDoc.getText(),reviewBefore);assert.deepEqual(await fs.readFile(reviewDoc.uri.fsPath),reviewDisk);assert.equal(review.summary.applied.length,0);assert(review.summary.proposed.length>0);});
  await wait(400);await check('review_state_rendered_in_webview',async()=>{assert(ui.outcome.includes('Изменения готовы к просмотру'));});
  currentCase='python-live-stop';assistant.mode='auto';stopAfterRealResponse=true;
  const stopBuffer=reviewDoc.getText(),stopDisk=await fs.readFile(reviewDoc.uri.fsPath),appliedBefore=[...assistant.proposals.values()].filter(p=>p.applied).length;
  const realStop=await assistant.run('Предложи и примени исправление total: удвой входное число и сохрани комментарии.');
  await check('live_response_stop_prevents_late_edits_with_known_cost',async()=>{const calls=report.requests.filter(r=>r.case===currentCase);assert.equal(calls.length,1);assert(calls[0].requestId&&calls[0].usage);assert.equal(realStop?.status,'stopped');assert.equal(assistant.state,'Остановлено');assert.equal(assistant.session.budget.unknown,false);assert.equal(assistant.session.budget.pending,null);assert.equal(reviewDoc.getText(),stopBuffer);assert.deepEqual(await fs.readFile(reviewDoc.uri.fsPath),stopDisk);assert.equal([...assistant.proposals.values()].filter(p=>p.applied).length,appliedBefore);});
  // This probe intentionally uses a synthetic transport, never an aborted paid request.
  const stopped=new Assistant({globalStorageUri:vscode.Uri.file(path.join(state,'stop'))});await stopped.restorePromise;stopped.key='synthetic-native-stop-key';stopped.mode='auto';let startedResolve;const started=new Promise(r=>{startedResolve=r;});let calls=0;
  stopped.core=()=>({...core,createSession:options=>actualFactory({...options,initialCheck:false,historyDirectory:undefined,provider:{ceiling:()=>0,async complete(_messages,_tools,{signal}){calls++;startedResolve();await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));return {text:'late synthetic response',toolCalls:[],costUsd:0,usage:{prompt_tokens:0,completion_tokens:0,total_tokens:0}};}}})});
  const pending=stopped.run('Synthetic cancellation probe');await started;const stopAt=Date.now();stopped.stop();await pending;
  await check('native_stop_rejects_late_synthetic_response',async()=>{assert(Date.now()-stopAt<2000);assert.equal(calls,1);assert.equal(stopped.state,'Остановлено');assert.equal(stopped.running,false);assert(!stopped.messages.some(m=>m.text.includes('late synthetic')));assert.equal(stopped.proposals.size,0);});
  report.webview={actualPackagedRenderer:true,observedDomSnapshots:domSnapshots.length,lastState:ui.state,lastOutcome:ui.outcome};
  const ledger=JSON.parse(await fs.readFile(path.join(process.env.MANGO_NATIVE_AI_LEDGER,'openai-acceptance.json'),'utf8'));assert(!ledger.unknown&&ledger.pending===null);report.budget={spent:ledger.spent,limit:ledger.limit,unknown:ledger.unknown};
  await fs.writeFile(path.join(state,'ledger-before-restart.json'),JSON.stringify({spent:ledger.spent,unknown:ledger.unknown}));
  // Persist a synthetic interrupted-controller checkpoint for the separate process phase.
  assistant.messages.push({role:'user',text:'native-restart-marker'});assistant.lastOutcome={status:'stopped',reason:'synthetic_restart_probe',summary:{modelCalls:0}};assistant.running=true;await assistant.save();assistant.running=false;
  report.syntheticRestartCheckpoint=true;
  if(report.results.some(r=>r.status==='FAIL'))throw Error('A native live outcome was not verified');
 }catch(error){report.error=String(error.stack);throw error;}
 finally{panel?.dispose();report.completedAt=new Date().toISOString();await fs.mkdir(path.dirname(reportFile),{recursive:true});const redact=value=>key?String(value).split(key).join('[REDACTED]'):String(value);await fs.writeFile(reportFile,redact(JSON.stringify(report,null,2))+'\n');}
};

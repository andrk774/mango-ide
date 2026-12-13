'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const core=require('../../../packages/core/index.cjs');
const {Workbench}=require('../workbench');
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-workbench-controller-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const root=path.join(dir,'project');await fs.mkdir(root);await fs.writeFile(path.join(root,'app.js'),"app.get('/items', handler);\nfunction handler() {}\n");
  const v={commands:{executeCommand:async()=>{}},window:{showQuickPick:async choices=>choices[0],showTextDocument:async()=>{}},workspace:{openTextDocument:async value=>value}};
  const assistant={root:()=>root,core:()=>core,workspaceBuffers:()=>({}),clean:String,key:'',running:false,publish(){},proposals:new Map()};
  return {v,assistant,workbench:new Workbench(v,{globalStorageUri:{fsPath:path.join(dir,'profile')}},assistant)};
}
test('controller connects project map, documentation snapshots and persisted user plans',async t=>{
  const {workbench:w}=await fixture(t);await w.dispatch({action:'map'});assert.equal(w.report.files[0].path,'app.js');
  await w.dispatch({action:'createPlan',title:'Add search',steps:'Read\nChange\nTest',files:'app.js',checks:'npm test'});let state=await w.store().read();assert.equal(state.plans.length,1);
  await w.dispatch({action:'step',id:state.plans[0].id,index:0,status:'done'});assert.equal((await w.store().read()).plans[0].steps[0].status,'done');await assert.rejects(w.dispatch({action:'step',id:'bad',index:0,status:'done'}));
  await w.dispatch({action:'docsTrack'});state=await w.store().read();assert(state.docs['app.js']);let draft;w.draft=async text=>draft=text;await w.dispatch({action:'docs'});assert.match(draft,/GET \/items/);
});
test('AI planning is read-only and never marks generated steps complete',async t=>{
  const {workbench:w}=await fixture(t);let asked;w.chooseFiles=async()=>['app.js'];w.ask=async(...args)=>{asked=args;return {status:'completed',text:JSON.stringify({title:'Plan',steps:['Inspect','Test'],files:['app.js'],checks:['npm test']})};};
  await w.dispatch({action:'aiPlan',title:'Add search'});assert.equal(asked[2],'plan');assert.equal(asked[3],true);assert.equal((await w.store().read()).plans[0].steps[0].status,'todo');
});
test('resuming an oversized saved plan refuses instead of silently dropping files',async t=>{
  const {workbench:w}=await fixture(t);let asked=false;w.ask=async()=>{asked=true;};
  const files=Array.from({length:13},(_,i)=>'file'+i+'.js');
  await w.store().update(s=>s.plans.push({id:'legacy',title:'All files',steps:[{text:'Inspect',status:'todo'}],files,checks:[]}));
  await assert.rejects(w.dispatch({action:'resumePlan',id:'legacy'}),/12 файлов/);assert.equal(asked,false);
  assert.deepEqual((await w.store().read()).plans[0].files,files);
  await assert.rejects(w.dispatch({action:'createPlan',title:'Too many',steps:'Inspect',files:files.join('\n')}),/12 файлов/);
});
test('project rules require explicit selection and can be cleared without changing a file',async t=>{
  const {workbench:w,v}=await fixture(t);v.window.showQuickPick=async choices=>[choices[0]];
  await w.dispatch({action:'rules'});assert.deepEqual((await w.store().read()).projectRules,['app.js']);
  v.window.showQuickPick=async()=>[];await w.dispatch({action:'rules'});assert.deepEqual((await w.store().read()).projectRules,[]);
  assert.match(await fs.readFile(path.join(w.assistant.root(),'app.js'),'utf8'),/app.get/);
});
test('restored history does not resume execution or reuse old apply permissions',async t=>{
  const {workbench:w,assistant:a}=await fixture(t);await w.record({root:a.root(),title:'Task',messages:[{role:'user',text:'task'}],outcome:{status:'proposed'}});const item=(await w.store().read()).history[0];
  a.mode='auto';a.proposals.set('old',{});a.progress={modelCalls:4};a.contextNames=[{path:'unrelated.js'}];await w.dispatch({action:'resumeHistory',id:item.id});assert.equal(a.mode,'review');assert.equal(a.proposals.size,0);assert.equal(a.messages[0].text,'task');assert.equal(a.running,false);
  assert.equal(a.lastOutcome.historical,true);assert.equal(a.progress,null);assert.deepEqual(a.contextNames,[]);assert.equal((await w.store().read()).history[0].outcome.historical,undefined);
  a.running=true;await assert.rejects(w.dispatch({action:'resumeHistory',id:item.id}),/остановите/);
});
test('cancelled model configuration leaves previous provider and key intact',async()=>{
  const {configure}=require('../model-settings');let changes=0,clears=0;const a={running:false,key:'old',vault:{clear:async()=>clears++}};
  const v={workspace:{getConfiguration:()=>({get:()=>'',update:async()=>changes++})},window:{showQuickPick:async()=>({local:true,kind:'openai'}),showInputBox:async()=>undefined}};
  await configure(v,a);assert.equal(a.key,'old');assert.equal(changes,0);assert.equal(clears,0);
});
test('Cline selector activates the installed extension without copying Mango credentials',async()=>{
  const {open,CLINE_ID}=require('../assistant-hub');let active=false,command;const v={window:{showQuickPick:async()=> 'Cline · отдельное расширение'},extensions:{getExtension:id=>{assert.equal(id,CLINE_ID);return {activate:async()=>active=true};}},commands:{executeCommand:async c=>command=c}};
  await open(v);assert(active);assert.equal(command,'claude-dev.SidebarProvider.focus');
});

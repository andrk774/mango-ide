'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const core=require('../../../packages/core/index.cjs');
const {listChanges,readPair,renderChanges,repair,validCheck}=require('../project-review');

test('Git comparison handles additions, deletions, dirty buffers, escaping and project exclusions',async()=>{
  const head='9'.repeat(40);
  const run=async(_,args)=>{
    const outputs={'rev-parse':head+'\n',diff:'M\0main.ts\0D\0old.ts\0A\0added.ts\0','ls-files':'<b>.js\0.env\0private/a.js\0','ls-tree':'draft.ts\0',show:'original'};
    return outputs[args[0]];
  };
  const workspace={ignores:async()=>[/^private\//],read:async path=>({text:'current '+path})};
  const a={root:()=>'/project',core:()=>core,clean:String,workbench:{workspace:()=>workspace},workspaceBuffers:()=>({'draft.ts':{dirty:true}})};
  const state=await listChanges(a,run);
  assert.deepEqual(state.files.map(f=>f.path),['main.ts','old.ts','added.ts','<b>.js','draft.ts']);
  assert(state.files[4].dirty);
  assert.match(renderChanges(state),/&lt;b&gt;\.js/);
  assert.deepEqual(await readPair(a,state,state.files[1],run),{before:'original',after:''});
  assert.deepEqual(await readPair(a,state,state.files[2],run),{before:'',after:'current added.ts'});
  assert.deepEqual(await readPair(a,state,state.files[4],run),{before:'original',after:'current draft.ts'});
  await assert.rejects(readPair(a,state,state.files[0],async()=>'\0'));
  await assert.rejects(readPair(a,state,state.files[0],async()=>'password=private'));
  a.root=()=>'/other';
  await assert.rejects(readPair(a,state,state.files[0],run));
});
function fixture(){
  const history=[],image='immutable-image',command=['npm','test'],root='/project';
  const baseline={language:'typescript',exitCode:2,reason:'exit',log:'src/main.ts(3,7): error TS2304',passed:false,snapshot:'v1',snapshotSha256:'v1',image,command};
  const final={...baseline,exitCode:0,passed:true,snapshot:'v2',snapshotSha256:'v2'};
  const window={showWarningMessage:(msg,options,first)=>first,showInformationMessage:m=>history.push(m)};
  const assistant={root:()=>root,mode:'review',clean:String,workspaceBuffers:()=>({}),proposals:new Map([['proposal',{root}]]),
    core:()=>({checkSnapshot:async()=>'v1'}),apply:async(id,preview)=>{history.push({id,preview});return {applied:true};}};
  const w={assistant,vscode:{window,commands:{executeCommand:async()=>{}}},
    scan:async()=>({files:[{path:'src/main.ts',imports:[],routes:[],symbols:[]}]}),
    check:async language=>{history.push(language||'initial');return language?final:baseline;},
    ask:async(prompt,files,role)=>{assert.match(prompt,/TS2304/);history.push({files,role});return {status:'proposed',summary:{proposed:['proposal']}};}};
  return {w,history,baseline,final};
}
test('repair uses only the current Review proposal, requests preview, and repeats the same Docker check',async()=>{
  const {w,history}=fixture();
  await repair(w);
  assert.deepEqual(history.slice(0,4),['initial',{files:['src/main.ts'],role:'fix'},{id:'proposal',preview:true},'typescript']);
  assert.match(history.at(-1),/прошла/);
});
test('repair stops on stale, truncated or infrastructure failures and never submits a passing build',async()=>{
  for(const override of [{truncated:true},{stale:true},{snapshotSha256:'other'},{exitCode:127},{reason:'timeout'},{passed:true,exitCode:2}]){
    const {w,history,baseline}=fixture();Object.assign(baseline,override);
    assert.equal(validCheck(baseline),false);
    await assert.rejects(repair(w));assert.deepEqual(history,['initial']);
  }
  const {w,history,baseline}=fixture();Object.assign(baseline,{passed:true,exitCode:0});await repair(w);
  assert.equal(history.length,2);assert.match(history[1],/не требуется/);
});
test('repair respects refusal, document changes and rejected diffs',async()=>{
  const first=fixture();first.w.vscode.window.showWarningMessage=()=>undefined;
  await repair(first.w);assert.deepEqual(first.history,['initial']);
  const second=fixture();second.w.assistant.core=()=>({checkSnapshot:()=> 'changed'});
  await assert.rejects(repair(second.w),/изменилось/);assert.deepEqual(second.history,['initial']);
  const third=fixture();third.w.assistant.apply=()=>({applied:false});
  await repair(third.w);assert.equal(third.history.length,2);
  const fourth=fixture();fourth.final.command=['other'];let message;
  fourth.w.vscode.window.showWarningMessage=(m,opts,first)=>{message=m;return first;};
  await repair(fourth.w);assert.match(message,/не подтверждено/);
});
test('Auto repair is only offered for an already approved mode and keeps the original check language',async()=>{
  const {w}=fixture();let options;
  w.assistant.mode='auto';w.assistant.run=async(_,opts)=>{options=opts;};
  w.vscode.window.showWarningMessage=(_m,_opts,_review,automatic)=>automatic;
  await repair(w);
  assert.deepEqual(options,{mode:'auto',role:'fix',checkLanguage:'typescript',contextPaths:['src/main.ts']});
});

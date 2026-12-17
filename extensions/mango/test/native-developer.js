'use strict';
// Extension-host acceptance. Run only in a disposable workspace with Node.js on PATH.
const v=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
exports.run=async function(){
  const root=v.workspace.workspaceFolders[0].uri.fsPath;
  assert.equal(await fs.readFile(path.join(root,'mango-test-workspace.txt'),'utf8'),'disposable\n');
  await fs.writeFile(path.join(root,'lib.js'),'exports.answer = () => 42;\n');
  await fs.writeFile(path.join(root,'cart.test.cjs'),"const {test}=require('node:test');\nconst {answer}=require('./lib.js');\ntest('success',()=>{if(answer()!==42)throw Error()});\ntest('failure',()=>{throw Error('intentional')});\n");
  await fs.writeFile(path.join(root,'launch.js'),"console.log('Mango debug sample');\n");
  const ext=v.extensions.getExtension('mango.mango-assistant');
  assert(ext);await ext.activate();
  const all=await v.commands.getCommands(true);
  for(const name of ['run','debug','symbols','modules','tests','test','coverage','python','configurations','problems'])assert(all.includes('mango.dev.'+name),name);
  for(const name of ['hex','studio','palette','agentic','ai','database','sql','disconnect','docker','kubernetes','gitBash','gitBashCommands','remote','catalog','autocomplete'])assert(all.includes('mango.tools.'+name),name);
  await v.commands.executeCommand('mango.tools.hex',v.Uri.file(path.join(root,'lib.js')));
  await v.commands.executeCommand('workbench.action.closeActiveEditor');
  await v.commands.executeCommand('mango.tools.studio');
  await v.commands.executeCommand('workbench.action.closeActiveEditor');
  await v.commands.executeCommand('mango.tools.ai');
  await v.commands.executeCommand('workbench.action.closeActiveEditor');
  await v.commands.executeCommand('mango.tools.catalog');
  await v.commands.executeCommand('workbench.action.closeActiveEditor');
  const {DatabaseSync}=require('node:sqlite');
  const filename=path.join(root,'native-test.db');
  const db=new DatabaseSync(filename);db.exec('CREATE TABLE IF NOT EXISTS demo(id INTEGER)');db.close();
  const reader=await require(path.join(ext.extensionPath,'database.js')).connect({kind:'sqlite',filename});
  try{
    assert.equal((await reader.tables())[0].name,'demo');
    assert.deepEqual((await reader.query('SELECT 42 AS n')).rows,[['42']]);
  }finally{await reader.close();}
  console.log('PASS native extension tools and SQLite');
  await v.commands.executeCommand('mango.dev.tests');
  const registered=require('../test-explorer');
  const entries=[],reports=[],picks=['success','failure','success'];
  const disposables=[];
  // Record the standard API calls while forwarding them to the native controller.
  const bridge={workspace:v.workspace,Uri:v.Uri,Range:v.Range,Position:v.Position,TestRunProfileKind:v.TestRunProfileKind,TestRunRequest:v.TestRunRequest,ProgressLocation:v.ProgressLocation,FileCoverage:v.FileCoverage,TestCoverageCount:v.TestCoverageCount,StatementCoverage:v.StatementCoverage,TestMessage:v.TestMessage,Location:v.Location,window:{withProgress:v.window.withProgress,showQuickPick:async options=>{const label=picks.shift(),entry=options.find(o=>o.label===label);assert(entry,label);return entry;}},
    tests:{createTestController:(_,name)=>{
      const ctl=v.tests.createTestController('mango.native-smoke',name);
      return new Proxy(ctl,{get(target,key){
        if(key==='createTestRun')return (...args)=>{
          const run=target.createTestRun(...args);
          return new Proxy(run,{get(o,k){
            if(['passed','failed','errored','skipped','addCoverage'].includes(k))return (...a)=>{
              if(k==='addCoverage')reports.push(a[0].uri.fsPath);else entries.push([a[0].label,k,a[1]?.message]);
              return o[k](...a);
            };
            return typeof o[k]==='function'?o[k].bind(o):o[k];
          }});
        };
        return typeof target[key]==='function'?target[key].bind(target):target[key];
      }});
    }}};
  const native=registered.register(bridge,{workspaceState:{get:()=>undefined},subscriptions:disposables},{
    root:()=>root,core:()=>require('../../../packages/core/index.cjs'),workspaceBuffers:()=>({}),clean:String,key:''});
  try {
    await native.pick();await native.pick();await native.pick(true);
    assert.deepEqual(entries.map(e=>e.slice(0,2)),[['success','passed'],['failure','failed'],['success','passed']],JSON.stringify(entries));
    assert(reports.includes(path.join(root,'lib.js')));
  } finally {disposables.forEach(d=>d.dispose());}
  console.log('PASS native test controller, selected pass and failure, Node line coverage');
  const doc=await v.workspace.openTextDocument(v.Uri.file(path.join(root,'launch.js')));
  await v.window.showTextDocument(doc);
  await fs.writeFile(path.join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{module:'ESNext',moduleResolution:'bundler',strict:true}}));
  await fs.writeFile(path.join(root,'pricing.ts'),'export function price() { return 42; }\n');
  await fs.writeFile(path.join(root,'basket.ts'),"import {price} from './pricing';\nconst result = price();\n");
  await fs.writeFile(path.join(root,'other.ts'),'export function price() { return 7; }\n');
  const basket=await v.workspace.openTextDocument(v.Uri.file(path.join(root,'basket.ts')));
  await v.window.showTextDocument(basket);
  const cursor=new v.Position(1,16);
  let defs=[];
  for(let i=0;i<25&&!defs.some(d=>(d.uri||d.targetUri).fsPath.endsWith('pricing.ts'));i++){
    defs=await v.commands.executeCommand('vscode.executeDefinitionProvider',basket.uri,cursor)||[];
    if(!defs.some(d=>(d.uri||d.targetUri).fsPath.endsWith('pricing.ts')))await new Promise(r=>setTimeout(r,300));
  }
  assert(defs.some(d=>(d.uri||d.targetUri).fsPath.endsWith('pricing.ts')),JSON.stringify(defs));
  const refs=await v.commands.executeCommand('vscode.executeReferenceProvider',basket.uri,cursor);
  assert(refs.some(d=>d.uri.fsPath.endsWith('pricing.ts')));
  assert(refs.every(d=>!d.uri.fsPath.endsWith('other.ts')));
  const target=await require('../developer').symbolDefinition(v,basket,cursor);
  await v.window.showTextDocument(target.uri,{selection:target.range});
  const edit=await v.commands.executeCommand('vscode.executeDocumentRenameProvider',target.uri,target.range.start,'newPrice');
  assert.deepEqual(edit.entries().map(([uri])=>path.basename(uri.fsPath)).sort(),['basket.ts','pricing.ts']);
  console.log('PASS TypeScript cross-file definitions, references and rename, unrelated symbol excluded');
  await v.window.showTextDocument(doc);
  if(!require('../developer').nativeAdapter(v,'node')){
    const started=[];
    const hook=v.tasks.onDidStartTaskProcess(event=>{
      if(event.execution.task.source==='Mango')started.push(event.execution);
    });
    try{
      await v.commands.executeCommand('mango.dev.debug');
      for(let i=0;i<120&&!started.length;i++)await new Promise(r=>setTimeout(r,100));
      assert(started.length>0,'Mango debugger task');
      assert.equal(started[0].task.execution.args[0],'inspect');
      console.log('PASS native Mango node inspect task');
    }finally{hook.dispose();for(const item of started)item.terminate();}
    return;
  }
  const started=[];
  const hook=v.debug.onDidStartDebugSession(s=>started.push(s));
  try {
    await v.commands.executeCommand('mango.dev.debug');
    for(let i=0;i<100&&!started.length;i++)await new Promise(r=>setTimeout(r,100));
    assert(started.some(session=>session.name.includes('launch.js')),JSON.stringify(started.map(s=>s.name)));
    console.log('PASS native Node debug session');
  } finally {hook.dispose();for(const s of started)await v.debug.stopDebugging(s);}
};

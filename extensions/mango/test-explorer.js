'use strict';
const path=require('node:path');
const tools=require('./test-tools');
function register(v,ctx,assistant) {
  const tests=v.tests.createTestController('mango.tests','Mango · Локальные тесты');
  const models=new WeakMap(),details=new WeakMap();
  let generation=0,active;
  const reset=()=>{generation++;active?.abort();tests.items.replace([]);};
  ctx.subscriptions.push(tests,v.workspace.onDidChangeWorkspaceFolders(reset),{dispose:reset});
  function workspace(root){
    return new (assistant.core().Workspace)(root,{maxFiles:32768,secrets:[assistant.key],buffers:assistant.workspaceBuffers(root)});
  }
  async function refresh(token){
    const id=++generation;
    if(!v.workspace.isTrusted||v.workspace.workspaceFolders?.length!==1){tests.items.replace([]);return;}
    const root=assistant.root(), ws=workspace(root), files=new Set(await ws.list()),items=[];
    for(const file of files){
      if(id!==generation||token?.isCancellationRequested)return;
      if(!tools.family(file))continue;
      let data;
      try{data=await ws.read(file);}catch{continue;}
      const suite=tools.discover(file,data.text,files);
      if(!suite)continue;
      const uri=v.Uri.file(path.join(root,file));
      const item=tests.createTestItem(file,path.basename(file),uri);
      item.description=[suite.runner||suite.kind,path.dirname(file)].join(' · ');
      models.set(item,{root,suite});
      for(const test of suite.tests){
        const entry=tests.createTestItem(file+'#'+test.line,test.name,uri);
        entry.range=new v.Range(test.line,0,test.line,0);
        models.set(entry,{root,suite,name:test.name});item.children.add(entry);
      }
      items.push(item);
    }
    if(id===generation&&assistant.root()===root&&!token?.isCancellationRequested)tests.items.replace(items);
    return items.length;
  }
  tests.resolveHandler=item=>item?undefined:refresh();
  tests.refreshHandler=refresh;
  let refreshTimer;
  const changes=v.workspace.onDidSaveTextDocument(doc=>{
    if(doc.uri.scheme==='file'&&tools.family(doc.uri.fsPath.replaceAll('\\','/'))&&tests.items.size){
      clearTimeout(refreshTimer);
      refreshTimer=setTimeout(()=>{void refresh().catch(()=>tests.items.replace([]));},400);
    }
  });
  ctx.subscriptions.push(changes,{dispose:()=>clearTimeout(refreshTimer)});
  function selection(request){
    const chosen=new Map(),excluded=new Set(request.exclude||[]);
    function visit(item){
      if(excluded.has(item)||!models.has(item))return;
      if(item.children.size&&[...excluded].some(x=>x.parent===item))item.children.forEach(visit);
      else chosen.set(item.id,item);
    }
    if(request.include)request.include.forEach(visit);else tests.items.forEach(visit);
    return [...chosen.values()].filter(x=>!x.parent||!chosen.has(x.parent.id));
  }
  async function coverage(run,suite,raw,root,ws){
    for(const file of tools.coverageFiles(raw)){
      const absolute=path.resolve(root,suite.dir,file.path),name=path.relative(root,absolute).split(path.sep).join('/');
      try{await ws.read(name,{overlay:false});}catch{continue;}
      const total=file.lines.length,covered=file.lines.filter(x=>x.count>0).length;
      const result=new v.FileCoverage(v.Uri.file(absolute),new v.TestCoverageCount(covered,total));
      details.set(result,file.lines);
      run.addCoverage(result);
    }
  }
  async function runRequest(request,token,withCoverage){
    const work=selection(request);
    if(!work.length)return;
    if(active)throw Error('Дождитесь завершения предыдущего запуска');
    const root=assistant.root();
    const run=tests.createTestRun(request),ac=new AbortController();
    active=ac;
    const subscriptions=[token,run.token].filter(Boolean).map(t=>t.onCancellationRequested(()=>ac.abort()));
    try{
      if(token.isCancellationRequested||run.token?.isCancellationRequested)ac.abort();
      const ws=workspace(root);
      const files=new Set(await ws.list());
      for(const item of work){
        const entry=models.get(item),{suite,name}=entry;
        if(ac.signal.aborted||entry.root!==root||(withCoverage&&suite.kind!=='node')){run.skipped(item);continue;}
        if(assistant.root()!==root)break;
        run.started(item);const start=Date.now();
        try{
          const data=await ws.read(suite.file,{overlay:false});
          const fresh=tools.discover(suite.file,data.text,files);
          if(v.workspace.textDocuments.some(d=>d.isDirty&&d.uri.fsPath===item.uri.fsPath)||!fresh||fresh.hash!==suite.hash||
             fresh.dir!==suite.dir||fresh.runner!==suite.runner)throw Error('Сохраните файл и обновите список тестов');
          const spec=tools.plan(fresh,name,{python:ctx.workspaceState.get('mango.python'),coverage:withCoverage});
          if(assistant.root()!==root||ac.signal.aborted)throw Error('Запуск отменён');
          const {code,stdout,stderr}=await tools.execute(spec,path.join(root,suite.dir),ac.signal);
          const log=assistant.clean((stdout+'\n'+(withCoverage?stderr.split(/^TN:/m)[0]:stderr)).slice(-60000));
          run.appendOutput((log.trimEnd()+'\n').replace(/\r?\n/g,'\r\n'),undefined,item);
          if(withCoverage)await coverage(run,suite,stderr,root,ws);
          const status=tools.outcome(suite.kind,name,code,stdout);
          if(status==='failed'){
            const message=new v.TestMessage(log.slice(-3000)||'Код завершения '+code);
            const match=stdout.split(path.basename(suite.file)+':')[1]?.match(/^(\d+)/);
            if(match&&Number(match[1])>0)message.location=new v.Location(item.uri,new v.Position(Number(match[1])-1,0));
            run.failed(item,message,Date.now()-start);
          }else if(status==='skipped')run.skipped(item);
          else run.passed(item,Date.now()-start);
        }catch(e){
          if(ac.signal.aborted)run.skipped(item);else run.errored(item,new v.TestMessage(assistant.clean(e.message)));
        }
      }
    }finally{active=undefined;subscriptions.forEach(x=>x.dispose());run.end();}
  }
  const profile=tests.createRunProfile('Mango · Запустить',v.TestRunProfileKind.Run,(req,t)=>runRequest(req,t,false),true);
  const cov=tests.createRunProfile('Mango · Покрытие Node.js',v.TestRunProfileKind.Coverage,(req,t)=>runRequest(req,t,true),true);
  cov.loadDetailedCoverage=async(_,file)=>(details.get(file)||[]).map(({count,line})=>new v.StatementCoverage(count,new v.Position(line,0)));
  ctx.subscriptions.push(profile,cov);
  async function pick(cover=false){
    await refresh();
    const choices=[];
    tests.items.forEach(item=>{
      const {suite}=models.get(item);
      if(cover&&suite.kind!=='node')return;
      choices.push({label:item.label,description:suite.file,detail:'Весь файл · '+(suite.runner||suite.kind),item});
      item.children.forEach(c=>choices.push({label:c.label,description:suite.file,detail:'Один тест',item:c}));
    });
    if(!choices.length)return v.window.showInformationMessage(cover?'Не найдены тесты node:test':'Поддерживаемые тесты не найдены');
    const choice=await v.window.showQuickPick(choices,{title:cover?'Запустить с покрытием':'Запустить локальные тесты',matchOnDescription:true});
    if(choice)await v.window.withProgress({location:v.ProgressLocation.Notification,title:'Mango · '+choice.label,cancellable:true},
      (_,token)=>runRequest(new v.TestRunRequest([choice.item],undefined,cover?cov:profile),token,cover));
  }
  return {refresh,pick,tests};
}
module.exports={register};

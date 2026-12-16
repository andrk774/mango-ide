'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {family,discover,plan,execute,coverageFiles,outcome,platformSpec}=require('../test-tools');
const {builds,processSpec,symbolDefinition}=require('../developer');
const {Workbench}=require('../workbench');
const js="const {test}=require('node:test');\nconst price=require('./price.js');\ntest('ok [v1.3] (1+1)',()=>{if(price()!==2)throw Error()});\ntest('broken',()=>{throw Error('expected failure')})\n";
test('node:test launches only the requested literal name and produces per-line coverage',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango tests '));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.writeFile(path.join(dir,'price.js'),'module.exports = () => 2;\n');
  await fs.writeFile(path.join(dir,'basket.test.cjs'),js);
  const suite=discover('basket.test.cjs',js,new Set());
  const run=(name,coverage=false)=>execute(plan(suite,name,{coverage}),dir,new AbortController().signal);
  const name=suite.tests[0].name;
  const result=await run(name,true);
  assert.equal(outcome(suite.kind,name,result.code,result.stdout),'passed',result.stderr);
  assert(!result.stdout.includes('broken'));
  assert(coverageFiles(result.stderr).some(f=>f.path.endsWith('price.js')&&f.lines.some(l=>l.line===0&&l.count>0)));
  const failure=await run('broken');assert.equal(outcome('node','broken',failure.code,failure.stdout),'failed');
  assert.throws(()=>plan(suite,'unknown'),/Обновите/);
  assert.equal(outcome('node','missing',0,'1..0\n# pass 1'),'skipped');
  assert(!discover('fake.test.js','// empty',new Set()));
});
test('runner cancels work and reports unavailable tools',async()=>{
  const ac=new AbortController();ac.abort();
  await assert.rejects(execute({bin:process.execPath,args:[]},process.cwd(),ac.signal),/отменён/);
  await assert.rejects(execute({bin:'mango-tool-not-installed-098',args:[]},process.cwd(),new AbortController().signal),/PATH/);
  await assert.rejects(execute({bin:process.execPath,args:['-e','setTimeout(()=>{},8000)']},process.cwd(),new AbortController().signal,150),/время/);
});
test('Go selection stays inside the selected file, pytest uses the selected Python',()=>{
  const names=new Set(['project/go.mod','api/pyproject.toml']);
  const go=discover('project/pkg/q_test.go','func TestOne(t *testing.T) {}\nfunc TestTwo(t *testing.T) {}',names);
  assert.equal(go.dir,'project');assert.deepEqual(plan(go).args.slice(-3),['-run','^(TestOne|TestTwo)$','./pkg']);
  assert.deepEqual(plan(go,'TestOne').args.slice(-3),['-run','^TestOne$','./pkg']);
  assert.equal(outcome('go',undefined,0,'no tests to run'),'skipped');
  assert.equal(outcome('go','TestOne',0,'--- PASS: TestOne (0s)'),'passed');
  const py=discover('api/tests/test_unit.py','async def test_string(): pass',names);
  assert.deepEqual(plan(py,'test_string',{python:'/path with spaces/python'}),{bin:'/path with spaces/python',args:['-m','pytest','-q','./tests/test_unit.py::test_string']});
  assert.equal(family('data.txt'),undefined);
  assert.equal(outcome('pytest','test_string',0,'1 skipped'),'skipped');
  assert.throws(()=>plan(py,undefined,{coverage:true}),/node:test/);
});
test('JVM uses the closest build and a qualified test selector',()=>{
  const names=new Set(['pom.xml','svc/build.gradle.kts','settings.gradle.kts','svc/src/test/kotlin/CartTest.kt']);
  const kt=discover('svc/src/test/kotlin/CartTest.kt','package example\nclass CartTest {\n @Test\n fun total() {}\n}',names);
  assert.equal(kt.dir,'svc');assert.deepEqual(plan(kt,'total'),{bin:'gradle',args:['test','--tests','example.CartTest.total']});
  const java=discover('src/test/java/XTest.java','package demo;\nclass XTest {\n @Test public void zero() {}\n}',names);
  assert.deepEqual(plan(java,'zero').args,['-B','-Dtest=demo.XTest#zero','test']);
  assert.equal(platformSpec(plan(java,'zero'),'win32').args[2],'mvn.cmd');
  assert.throws(()=>platformSpec({bin:'gradle',args:['invalid&param']},'win32'));
  const mod=builds([...names]).find(x=>x.dir==='svc');
  assert.equal(mod.parent,'.');assert.deepEqual(mod.source,['src/test/kotlin']);
});
test('debugger fallback preserves paths as one argument and language services disambiguate symbols',async()=>{
  assert.deepEqual(processSpec('/a b/file.ts',null,true).args,['inspect','/a b/file.ts']);
  assert.deepEqual(processSpec('file.py','env/python',true).args,['-m','pdb','file.py']);
  assert.deepEqual(processSpec('dir/main.go',null,true).args,['debug','.']);
  const target={scheme:'file',path:'src.ts'};
  const v={commands:{executeCommand:async()=>[{targetUri:target,targetSelectionRange:'decl'},{uri:{scheme:'other'},range:1}]},workspace:{getWorkspaceFolder:()=>true}};
  assert.deepEqual(await symbolDefinition(v,{},{}),{uri:target,range:'decl'});
  v.commands.executeCommand=async()=>[];
  await assert.rejects(symbolDefinition(v,{},{}),/Языковая/);
});
test('webview accepts only explicit developer actions, never runner arguments',async()=>{
  const calls=[],w=new Workbench({commands:{executeCommand:(...args)=>calls.push(args)}},{},{});
  await w.dispatch({action:'developer',id:'symbols',file:'irrelevant'});
  assert.deepEqual(calls,[['mango.dev.symbols']]);
  await assert.rejects(w.dispatch({action:'developer',id:'other'}),/Неизвестная/);
});
test('seven templates create runnable test targets and never overwrite existing folders',async t=>{
  const {templates,create,invalidName}=require('../project-templates');
  const parent=await fs.mkdtemp(path.join(os.tmpdir(),'mango-template-'));
  t.after(()=>fs.rm(parent,{recursive:true,force:true}));
  assert.equal(templates.length,7);
  for(const {label,files} of templates){
    const root=await create(parent,'Мой проект '+label,label);
    const test=Object.keys(files).find(family);
    const suite=discover(test,await fs.readFile(path.join(root,test),'utf8'),new Set(Object.keys(files)));
    assert.equal(suite.tests.length,1,label);
    await fs.writeFile(path.join(root,test),'retained');
    await assert.rejects(create(parent,path.basename(root),label),/уже существует/);
    assert.equal(await fs.readFile(path.join(root,test),'utf8'),'retained');
  }
  for(const name of ['..','../file','C:\\temp','LPT1','dir.','name ',''])assert(invalidName(name));
});
test('diagnostic levels retain project boundaries and show errors first',()=>{
  const {issues}=require('../developer'),file={scheme:'file',fsPath:'src/a.ts'};
  const diagnostics=[{severity:2},{severity:1},{severity:0}].map(x=>({...x,range:{start:{line:1}}}));
  const source=[[file,diagnostics],[{scheme:'file',fsPath:'other/a.ts'},diagnostics],[{scheme:'output'},diagnostics]];
  const filter=level=>issues(source,level,x=>x===file).map(e=>e.diagnostic.severity);
  assert.deepEqual(filter('errors'),[0]);assert.deepEqual(filter('warnings'),[0,1]);assert.deepEqual(filter('all'),[0,1,2]);
});

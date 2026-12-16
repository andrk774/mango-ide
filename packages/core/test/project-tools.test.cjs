'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Workspace}=require('../workspace.cjs');
const {projectMap,documentation,staleness,compareTranslations,digest}=require('../project-tools.cjs');
test('project map uses current editor contents, local dependencies and source citations',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-map-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'app.js'),"import {value} from './value.js';\napp.get('/old', fn);\n");await fs.writeFile(path.join(root,'value.js'),'export function value() {}\n');await fs.writeFile(path.join(root,'.env'),'secret=private');
  const text="import {value} from './value.js';\napp.get('/new', fn);\n";
  const map=await projectMap(new Workspace(root,{buffers:()=>({'app.js':{text,dirty:true}})}));
  assert.equal(map.files.length,2);assert.equal(map.files[0].routes[0].route,'/new');assert.equal(map.files[0].routes[0].line,2);assert.equal(map.files[0].imports[0].target,'value.js');assert.equal(map.files[0].hash,digest(text));assert(map.files[0].dirty);
  assert.match(documentation(map),/GET \/new/);assert.match(documentation(map),/app.js:2/);assert(!documentation(map).includes('private'));
  const previous=Object.fromEntries(map.files.map(f=>[f.path,f.hash]));await fs.writeFile(path.join(root,'value.js'),'export function next() {}');const changed=staleness(previous,await projectMap(new Workspace(root)));assert.deepEqual(changed.changed,['app.js','value.js']);
});
test('bounded map reports omissions and never claims removed files from a partial scan',async()=>{
  const map=await projectMap({list:async()=>['a.js','b.js'],read:async name=>({path:name,text:'function x(){}'})},{maxFiles:1});assert(map.partial);assert.equal(map.omitted.length,1);assert.deepEqual(staleness({'b.js':'old'},map).removed,[]);
});
test('translation checks detect missing/extra keys, blank values, parameters and glossary',()=>{
  const result=compareTranslations({hello:'Hello {name}',settings:'Settings',empty:'Text',nested:{n:'%s %d'},missing:'X'},{hello:'Привет {user}',settings:'Опции',empty:' ',nested:{n:'%s %d'},extra:'Y'},{Settings:'Настройки'});
  assert.deepEqual(result.issues.map(i=>i.kind).sort(),['empty','extra','glossary','missing','placeholders']);
  assert.equal(compareTranslations({x:'{{name}} {n, plural, one {one} other {many}}'},{x:'{{name}} {n, plural, one {один} other {много}}'}).issues.length,0);
});
test('ambiguous translation keys and arrays are rejected',()=>{
  assert.throws(()=>compareTranslations({'a.b':'x',a:{b:'y'}},{}),/Ambiguous/);assert.throws(()=>compareTranslations({x:['a']},{}),/strings/);
});

test('concurrent map keeps traversal order, limits reads and preserves cache on cancellation',async()=>{
  const names=Array.from({length:19},(_,i)=>i+'.js');
  let active=0,peak=0;
  const cache=new Map(),workspace={list:async()=>names,read:async name=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,name==='0.js'?14:1));active--;
    return {path:name,text:'const value=1;'};
  }};
  const first=await projectMap(workspace,{cache});
  assert(peak>1&&peak<=8);
  assert.deepEqual(first.files.map(f=>f.path),names);
  const snapshot=[...cache],stop=new AbortController();
  await assert.rejects(projectMap({...workspace,read:async name=>{
    stop.abort();return {path:name,text:'new'};
  }},{cache,signal:stop.signal}),{name:'AbortError'});
  assert.deepEqual([...cache],snapshot);
  assert.equal((await projectMap(workspace,{cache})).reused,19);
});
test('Docker stops before starting a job when cgroups or required limits are unavailable',async()=>{
  const {DockerExecutor}=require('../executor.cjs');
  const check=values=>DockerExecutor.prototype.available.call({command:async()=> 'MANGO_INFO|linux|amd64|Test|'+values.join('|')+'\n'});
  const caps=['systemd',true,true,true,true];
  assert.equal((await check(caps)).available,true);
  for(let i=0;i<caps.length;i++){
    const incomplete=caps.slice();incomplete[i]=i?false:'none';
    const status=await check(incomplete);
    assert.equal(status.available,false);assert.match(status.reason,/cgroups/);
  }
});

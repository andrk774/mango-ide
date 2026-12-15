'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {projectMap}=require('../project-tools.cjs');
const {graph}=require('../workflow-tools.cjs');
const scan=(data,options={})=>projectMap({list:async()=>Object.keys(data),read:async path=>{
  if (data[path]===null) throw Error('Excluded');
  return {path,text:data[path]};
}},options);
const find=(map,path)=>map.files.find(f=>f.path===path);
test('a thousand files, reverse impact chain, cached symbols, excluded and changed overlays',async()=>{
  const data=Object.fromEntries(Array.from({length:1000},(_,i)=>[i+'.ts',i===999?'export const x=0':"import './"+(i+1)+"'"]));
  const cache=new Map();
  const map=await scan(data,{cache});
  assert.equal(map.partial,false);
  assert.equal(graph(map,'999.ts').impacted.length,1000);
  data['2.ts']='function updated() {}'; data['999.ts']=null;
  const later=await scan(data,{cache});
  assert.equal(later.reused,998);assert.equal(later.partial,true);
  assert.equal(find(later,'2.ts').symbols[0].name,'updated');
  assert.equal(find(later,'998.ts').imports[0].target,undefined);
  assert.equal(cache.has('999.ts'),false);
  assert.equal(find(map,'998.ts').imports[0].target,'999.ts');
});
test('JSONC paths, inheritance, baseUrl, nearest config, explicit JS and no outside files',async()=>{
  const data={
    'tsconfig.base.json':'{/* defaults */"compilerOptions":{"baseUrl":".","paths":{"@app/*":["missing/*","src/*"],"@app/price":["alt"],"bad/*":["../*"],},},}',
    'tsconfig.json':'{"extends":"./tsconfig.base"} // URL https://example.com',
    'src/index.ts':"import {f} from '@app/f'; import './f.js'; import '@app/price'; import 'src/f'; import 'bad/alt'",
    'src/f.ts':'export const f=()=>1','src/price.ts':'','alt.ts':'',
    'web/jsconfig.json':'{"compilerOptions":{"paths":{"@app/*":["./lib/*"]}}}',
    'web/lib/f.js':'','web/test.js':"export {f} from '@app/f'"
  };
  const map=await scan(data);
  assert.deepEqual(find(map,'src/index.ts').imports.map(i=>i.target),['src/f.ts','src/f.ts','alt.ts','src/f.ts',undefined]);
  assert.equal(find(map,'web/test.js').imports[0].target,'web/lib/f.js');
  assert.equal(map.partial,false);
  data['tsconfig.base.json']='{"extends":"./tsconfig"}';
  assert.equal((await scan(data)).partial,true);
  data['tsconfig.base.json']='bad json';
  assert.equal((await scan(data)).partial,true);
});
test('Kotlin and Java source and build files, known static imports and duplicate class names',async()=>{
  const data={'pom.xml':'','gradle.properties':'','settings.gradle.kts':'','app/build.gradle':'',
    'Price.java':'package shop;\npublic final class Price {\n public static int read() { return 2; }\n}',
    'Shop.kt':'package demo\nimport shop.Price\ninternal data class Item(val x: Int)\nsuspend fun pay() = Price.read()',
    'Main.java':'import static shop.Price.read;\npublic class Main {}'};
  const map=await scan(data);
  assert.equal(map.files.length,7);
  assert.deepEqual(find(map,'Price.java').symbols.map(s=>s.name),['Price','read']);
  assert.deepEqual(find(map,'Shop.kt').symbols.map(s=>s.name),['Item','pay']);
  assert.deepEqual(new Set(graph(map,'Price.java').impacted),new Set(['Price.java','Main.java','Shop.kt']));
  data['lib/Price.java']=data['Price.java'];
  assert.equal(find(await scan(data),'Shop.kt').imports[0].target,undefined);
});
test('Go modules, methods and package imports exclude test implementations',async()=>{
  const m=await scan({'go.work':'','svc/go.mod':'module mango/svc','go.mod':'module mango',
    'main.go':'package main\nimport (\n api "mango/svc/api"\n)\nfunc main() {}',
    'svc/api/item.go':'package api\ntype Item struct{}\nfunc (i *Item) Price() int {return 1}',
    'svc/api/api.go':'','svc/api/api_test.go':''});
  assert.equal(m.files.length,7);
  assert.deepEqual(find(m,'svc/api/item.go').symbols.map(x=>x.name),['Item','Price']);
  assert.deepEqual(find(m,'main.go').imports.map(x=>x.target),['svc/api/item.go','svc/api/api.go']);
});
test('byte budget does not discard smaller files and abort is honored',async()=>{
  const data={'one.ts':'xx','two.ts':'x'};
  const map=await scan(data,{maxBytes:1});
  assert.equal(map.files[0].path,'two.ts');assert.equal(map.scannedBytes,1);
  await assert.rejects(scan(data,{signal:AbortSignal.abort()}),{name:'AbortError'});
});
test('workbench search can inspect more files without changing the agent budget',async()=>{
  const {Workspace}=require('../workspace.cjs');
  const workspace=new Workspace('.');
  workspace.list=async()=>Array.from({length:450},(_,i)=>i+'.ts');
  workspace.read=async name=>({text:name==='400.ts'?'needle':''});
  assert.equal((await workspace.search('needle')).hits.length,0);
  const result=await workspace.search('needle',{maxFiles:4096,maxHits:1000,maxBytes:32*1024*1024});
  assert.equal(result.hits[0].path,'400.ts');assert.equal(result.truncated,false);
});

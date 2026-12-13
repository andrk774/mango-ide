'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const tools=require('../workflow-tools.cjs');
const file=(name,imports=[],routes=[])=>({path:name,hash:name,imports,routes,symbols:[],dirty:false});
test('criteria and checkpoints require evidence for the exact current snapshot',()=>{
 const p={criteria:tools.criteria('Search returns matching rows',true),steps:[{text:'Implement'},{text:'Document'}],evidence:{}};
 assert.throws(()=>tools.completePlan(p,'a'),/Подтвердите/);
 p.evidence={'manual-0':{confirmed:true,snapshot:'a'},'project-check':{passed:true,snapshot:'a'}};
 assert.deepEqual(tools.acceptance(p,'a').map(c=>c.status),['confirmed','verified']);tools.completePlan(p,'a');
 assert.deepEqual(tools.acceptance(p,'b').map(c=>c.status),['stale','stale']);assert.throws(()=>tools.completePlan(p,'b'));
 p.checkpoint={step:0,snapshot:'a'};assert.equal(tools.resumePlan(p,'a').start,1);assert.equal(tools.resumePlan(p,'b').start,0);assert.match(tools.resumePlan(p,'b').warning,/изменились/);
});
test('queue respects dependencies and rejects cycles or missing plans',()=>{
 const plans=[{id:'a',dependencies:[]},{id:'b',dependencies:['a']}];assert.deepEqual(tools.queue(plans).map(p=>p.queueState),['ready','blocked']);
 plans[0].completed={snapshot:'a'};assert.equal(tools.queue(plans)[1].queueState,'ready');plans[0].dependencies=['b'];assert.throws(()=>tools.queue(plans),/Цикл/);assert.throws(()=>tools.queue([{id:'x',dependencies:['missing']}]),/не найден/);
});
test('impact follows reverse imports and diagnostics relate real line references to edits and tests',()=>{
 const map={partial:false,files:[file('src/api.js',[{target:'src/db.js',line:1}]),file('src/db.js'),file('test/api.test.js',[{target:'src/api.js',line:1}])]};
 assert.deepEqual(new Set(tools.graph(map,'src/db.js').impacted),new Set(['src/db.js','src/api.js','test/api.test.js']));
 const result=tools.diagnose(map,'Error at src/api.js:8:2','+++ b/src/api.js\n@@ -8 +8,2 @@\n');assert.equal(result.references[0].changed,true);assert.deepEqual(result.tests,['test/api.test.js']);
});
test('documentation drift records removed routes without claiming removals from a partial scan',()=>{
 const before=tools.docsDrift(null,{files:[file('app.py',[],[{method:'GET',route:'/old'}])],partial:false}).current;
 const changed=file('app.py',[],[{method:'POST',route:'/new'}]);changed.hash='new';const result=tools.docsDrift(before,{files:[changed],partial:false});
 assert.deepEqual(result.changed[0].removedRoutes,['GET /old']);assert.deepEqual(result.changed[0].addedRoutes,['POST /new']);assert.deepEqual(tools.docsDrift(before,{files:[],partial:true}).removed,[]);
});
test('translation expansion is a layout hint, and handoff binds selected text to a commit',()=>{
 assert.equal(tools.translationSizing({save:'Save'},{save:'Сохранить все изменения текущего документа'}).length,1);
 const bundle=tools.handoff({project:{repo:'owner/repo',branch:'main',source_sha:'a'.repeat(40)},task:{kind:'question'},files:[{path:'app.py',text:'print(1)'}]});assert.equal(bundle.context[0].sha256.length,64);assert.equal(bundle.format,'mango-task/v1');assert(!JSON.stringify(bundle).includes('print(1)'));
});
test('Python dependency map resolves relative modules and package imports',async()=>{
 const {projectMap}=require('../project-tools.cjs');
 const files={'backend/mango/main.py':'from .provider import Provider\nfrom mango import execution\n','backend/mango/provider.py':'class Provider: pass\n','backend/mango/__init__.py':'','backend/mango/execution.py':'from . import provider\n'};
 const map=await projectMap({list:async()=>Object.keys(files),read:async path=>({path,text:files[path]})});
 assert.equal(map.files.find(f=>f.path.endsWith('/main.py')).imports[0].target,'backend/mango/provider.py');
 assert.equal(map.files.find(f=>f.path.endsWith('/execution.py')).imports[0].target,'backend/mango/provider.py');
});

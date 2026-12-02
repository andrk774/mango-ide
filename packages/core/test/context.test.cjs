'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Workspace}=require('../workspace.cjs');
const {prepareContext}=require('../context.cjs');
async function fixture(t,files){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-context-'));
 t.after(async()=>{const resolved=await fs.realpath(root);assert(resolved.startsWith(await fs.realpath(os.tmpdir())));await fs.rm(root,{recursive:true,force:true});});
 for(const [name,text] of Object.entries(files)){await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name),text);}
 return root;
}
test('related JS context follows literal dependencies recursively and related tests deterministically',async t=>{
 const root=await fixture(t,{'src/main.ts':"import {calc} from './calc.js';\nexport {tax} from '../shared/tax';\nconst ignored = `import './unrelated.ts'`;\n// import './unrelated.ts'\n",'src/calc.ts':"const money=require('../shared/money'); export const calc=money;",'shared/tax.ts':'export const tax=1;','shared/money.ts':'export const money=2;','src/test_main.ts':"import {calc} from './calc.js';\nimport './assertions.ts';",'src/assertions.ts':'export const assertion=true;','src/unrelated.ts':'unrelated data'});
 const result=await prepareContext(new Workspace(root),['src/main.ts']);
 assert.deepEqual(result.files.map(f=>f.path),['src/main.ts','src/calc.ts','shared/tax.ts','shared/money.ts','src/test_main.ts','src/assertions.ts']);assert.deepEqual(result.omitted,[]);
});
test('Python context resolves nested local and relative packages, excluding import text inside docstrings',async t=>{
 const root=await fixture(t,{'main.py':'from package import calc\nimport sys\n"""\nimport unrelated\n"""\n','package/__init__.py':'','package/calc.py':'from .money import amount\nfrom ..validation import valid\n','package/money.py':'amount = 2\n','validation.py':'valid=True\n','test_main.py':'import main\n','unrelated.py':'sensitive unrelated text'});
 const result=await prepareContext(new Workspace(root),['main.py']);
 assert.deepEqual(result.files.map(f=>f.path),['main.py','package/__init__.py','package/calc.py','package/money.py','validation.py','test_main.py']);
});
test('selected dirty buffers choose their actual dependencies and preserve disk baseline',async t=>{
 const disk="import './old.ts';\n",dirty="import './new.ts';\n";
 const root=await fixture(t,{'main.ts':disk,'old.ts':'old','new.ts':'new'});
 const result=await prepareContext(new Workspace(root,{buffers:()=>({'main.ts':{text:dirty,version:12}})}),['main.ts']);
 assert.deepEqual(result.files.map(f=>f.path),['main.ts','new.ts']);assert.equal(result.files[0].text,dirty);assert.equal(result.files[0].dirty,true);assert.equal(result.files[0].version,12);assert.equal(result.files[0].sha256,crypto.createHash('sha256').update(disk).digest('hex'));assert.equal(await fs.readFile(path.join(root,'main.ts'),'utf8'),disk);
});
test('automatic dependencies never expose ignored files, secret text or outside-root targets',async t=>{
 const secret='opaque-marker-for-exclusion';
 const root=await fixture(t,{'main.ts':"import './ignored.ts'; import './credential.ts'; import '../outside.ts'; import './.env'; import './good.ts';",'.mangoignore':'ignored.ts\n','ignored.ts':'ignored fixture','credential.ts':secret,'.env':'hidden fixture','good.ts':'allowed'});
 const result=await prepareContext(new Workspace(root,{secrets:[secret]}),['main.ts']);
 assert.deepEqual(result.files.map(f=>f.path),['main.ts','good.ts']);assert(!JSON.stringify(result).includes(secret));assert(!JSON.stringify(result).includes('ignored fixture'));assert(result.omitted.some(f=>f.path==='ignored.ts'));assert(result.omitted.every(f=>f.reason==='unavailable-or-excluded'));
 await assert.rejects(prepareContext(new Workspace(root),['../outside.ts']));await assert.rejects(prepareContext(new Workspace(root),['.env']));
});
test('linked dependencies are excluded without exposing their targets',async t=>{
 const root=await fixture(t,{'main.ts':"import './hard.ts'; import './linked/secret.ts'; import './good.ts';",'good.ts':'allowed'});
 const outside=await fixture(t,{'secret.ts':'outside contents'});
 await fs.link(path.join(outside,'secret.ts'),path.join(root,'hard.ts'));
 await fs.symlink(outside,path.join(root,'linked'),process.platform==='win32'?'junction':'dir');
 const result=await prepareContext(new Workspace(root),['main.ts']);
 assert.deepEqual(result.files.map(f=>f.path),['main.ts','good.ts']);assert.equal(result.omitted.length,2);assert(!JSON.stringify(result).includes('outside contents'));
});
test('context file and byte limits preserve explicit selections and report bounded omissions',async t=>{
 const sources=Object.fromEntries(Array.from({length:30},(_,i)=>['dep'+i+'.ts','export const value'+i+'=1;']));
 const root=await fixture(t,{'main.ts':Array.from({length:30},(_,i)=>`import './dep${i}.ts';`).join('\n'),'selected.ts':'selected',...sources});
 const limited=await prepareContext(new Workspace(root),['main.ts','selected.ts']);assert.equal(limited.files.length,24);assert.deepEqual(limited.files.slice(0,2).map(f=>f.path),['main.ts','selected.ts']);assert(limited.omitted.some(f=>f.reason==='file-limit'));assert(limited.omitted.length<=64);
 const small=await fixture(t,{'main.ts':"import './a'; import './b';",'a.ts':'A'.repeat(30),'b.ts':'B'.repeat(30)});
 const bytes=await prepareContext(new Workspace(small,{maxBytes:70}),['main.ts']);assert.deepEqual(bytes.files.map(f=>f.path),['main.ts','a.ts']);assert(bytes.omitted.some(f=>f.path==='b.ts'&&f.reason==='byte-limit'));
 await assert.rejects(prepareContext(new Workspace(small,{maxBytes:50}),['main.ts','a.ts']),/context exceeds/);
});
test('dependency discovery attempts are bounded for unresolved Python imports',async t=>{
 const root=await fixture(t,{'main.py':Array.from({length:300},(_,i)=>'import module'+i).join('\n')});const workspace=new Workspace(root);let reads=0;const read=workspace.read.bind(workspace);workspace.read=async(...args)=>{reads++;return read(...args);};
 const result=await prepareContext(workspace,['main.py']);assert.equal(result.files.length,1);assert(reads<=257);assert(result.omitted.some(f=>f.reason==='discovery-limit'));assert(result.omitted.length<=64);
});

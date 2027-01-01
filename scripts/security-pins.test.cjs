'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {test}=require('node:test');
const root=path.resolve(__dirname,'..');
const rules={'http-cache-semantics':[4,3,0],parse5:[8,1,1],koa:[3,3,1],domutils:[4,1,0],hono:[4,13,26],'es-toolkit':[1,53,1],'postcss-selector-parser':[7,1,8],axios:[1,22,0],
 '@grpc/grpc-js':[1,14,7],tar:[8,2,3],'node-forge':[1,5,0],minimatch:[11,0,31],glob:[15,0,14]};
// These libraries maintain separate security releases for legacy major versions.
const maintained={'ws@7':[7,5,16],'ws@8':[8,23,4],'js-yaml@3':[3,15,3],'js-yaml@4':[4,3,3]};
function belowFloor(pkg,version){
 if(!Object.hasOwn(rules,pkg)&&pkg!=='ws'&&pkg!=='js-yaml')return false;
 const match=/^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(version);
 if(!match)return true;
 const [a,b,c]=match.slice(1,4).map(Number);
 const floor=maintained[pkg+'@'+a]||rules[pkg];
 if(!floor)return false;
 if((pkg==='minimatch'&&a<9)||(pkg==='parse5'&&a<7)||(pkg==='axios'&&a<1)||(pkg==='postcss-selector-parser'&&a!==7))return false;
 const [x,y,z]=floor;
 if(a!==x)return a<x;
 if(b!==y)return b<y;
 return c<z||(c===z&&!!match[4]);
}
function npmFailures(lock){
 assert.ok([2,3].includes(lock.lockfileVersion)&&lock.packages?.['']&&!Array.isArray(lock.packages),'Expected an npm packages lock');
 const failures=[];
 for(const [location,entry] of Object.entries(lock.packages)){
  if(!location||entry.link)continue;
  // Aliases record the real package in name. Keep the scope on nested installations.
  const pkg=entry.name||location.split('node_modules/').at(-1);
  if(belowFloor(pkg,entry.version))failures.push(pkg+'@'+entry.version+' in '+location);
 }
 return failures;
}
for(const prefix of ['','build-','remote-'])test('audited dependency floors in '+(prefix||'root')+' lock',()=>{
 const lock=fs.readFileSync(path.join(root,'patches/code-oss-dependencies',prefix+'pnpm-lock.yaml'),'utf8');
 const failures=[];
 for(const [,pkg,ver] of lock.matchAll(/^  ['"]?([@a-z0-9/.-]+)@(\d+\.\d+\.\d+(?:-[\w.-]+)?)['"]?:$/gm)){
  if(belowFloor(pkg,ver))failures.push(pkg+'@'+ver);
 }
 assert.deepEqual(failures,[]);
});
for(const dir of ['packages/core','extensions/mango'])test('audited dependency floors in '+dir+'/package-lock.json',()=>{
 const lock=JSON.parse(fs.readFileSync(path.join(root,dir,'package-lock.json'),'utf8'));
 assert.deepEqual(npmFailures(lock),[]);
});
test('package-lock checks nested, scoped and aliased dependencies against the same floors',()=>{
 const lock={lockfileVersion:3,packages:{
  '':{},'node_modules/ws':{version:'7.5.15'},
  'node_modules/child/node_modules/ws':{version:'8.23.3'},
  'node_modules/child/node_modules/@grpc/grpc-js':{version:'1.14.6'},
  'node_modules/alias':{name:'js-yaml',version:'4.3.2'},
  'node_modules/tar':{version:'8.2.3-rc.1'},
  'node_modules/a/node_modules/ws':{version:'7.5.16'},
  'node_modules/b/node_modules/ws':{version:'8.23.4'}
 }};
 assert.deepEqual(npmFailures(lock).map(s=>s.split(' in ')[0]),['ws@7.5.15','ws@8.23.3','@grpc/grpc-js@1.14.6','js-yaml@4.3.2','tar@8.2.3-rc.1']);
 assert.throws(()=>npmFailures({lockfileVersion:3}));
});

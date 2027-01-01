const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const dir=path.resolve(__dirname,'../patches/code-oss-dependencies');
const {test}=require('node:test');
for(const prefix of ['','build-','remote-'])test('audited dependency floors in '+(prefix||'root')+' lock',()=>{
 const lock=fs.readFileSync(path.join(dir,prefix+'pnpm-lock.yaml'),'utf8');
 const rules={'http-cache-semantics':[4,3,0],parse5:[8,1,1],koa:[3,3,1],domutils:[4,1,0],hono:[4,13,26],'es-toolkit':[1,53,1],'postcss-selector-parser':[7,1,8],axios:[1,22,0],
   '@grpc/grpc-js':[1,14,7],tar:[8,2,3],'node-forge':[1,5,0],minimatch:[11,0,31]};
 // These libraries maintain separate security releases for legacy major versions.
 const maintained={'ws@7':[7,5,16],'ws@8':[8,23,4],'js-yaml@3':[3,15,3],'js-yaml@4':[4,3,3]};
 rules.glob=[15,0,14];
 const failures=[];
 for(const [,pkg,ver] of lock.matchAll(/^  '?([@a-z0-9/.-]+)@(\d+\.\d+\.\d+)'?:$/gm)){
  const [a,b,c]=ver.split('.').map(Number);
  const floor=maintained[pkg+'@'+a]||rules[pkg];
  if(!floor)continue;
  const [x,y,z]=floor;
  if((pkg==='minimatch'&&a<9)||(pkg==='parse5'&&a<7)||(pkg==='axios'&&a<1)||(pkg==='postcss-selector-parser'&&a!==7))continue;
  if(a<x||a===x&&(b<y||b===y&&c<z))failures.push(pkg+'@'+ver);
 }
 assert.deepEqual(failures,[]);
});

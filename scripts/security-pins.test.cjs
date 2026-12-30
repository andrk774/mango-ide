const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const dir=path.resolve(__dirname,'../patches/code-oss-dependencies');
const {test}=require('node:test');
for(const prefix of ['','build-','remote-'])test('audited dependency floors in '+(prefix||'root')+' lock',()=>{
 const lock=fs.readFileSync(path.join(dir,prefix+'pnpm-lock.yaml'),'utf8');
 const rules={'http-cache-semantics':[4,3,0],parse5:[8,1,1],koa:[3,3,1],domutils:[4,1,0],hono:[4,13,26],'es-toolkit':[1,53,1],'postcss-selector-parser':[7,1,8],axios:[1,22,0],
   '@grpc/grpc-js':[1,14,7],tar:[8,2,3],'node-forge':[1,5,0],minimatch:[11,0,31]};
 const failures=[];
 for(const [,pkg,ver] of lock.matchAll(/^  '?([@a-z0-9/.-]+)@(\d+\.\d+\.\d+)'?:$/gm)){
  if(!rules[pkg])continue;
  const [a,b,c]=ver.split('.').map(Number),[x,y,z]=rules[pkg];
  if((pkg==='minimatch'&&a<9)||(pkg==='parse5'&&a<7)||(pkg==='axios'&&a<1)||(pkg==='postcss-selector-parser'&&a!==7))continue;
  if(a<x||a===x&&(b<y||b===y&&c<z))failures.push(pkg+'@'+ver);
 }
 assert.deepEqual(failures,[]);
});

'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=path.resolve(__dirname,'../packages/core');
const {Workspace}=require(base+'/workspace.cjs'),{projectMap}=require(base+'/project-tools.cjs');
const count=22408;
(async()=>{
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mango-map-bench-'));
 try{
  for(let n=0;n<count;n++){
    const dir=path.join(root,'pkg'+Math.floor(n/100));if(n%100===0)fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'f'+n+'.js'),'export const price'+n+' = '+n+';\n');
  }
 const cache=new Map();
 for(let i=0;i<2;i++){
   const start=performance.now();
   const m=await projectMap(new Workspace(root,{maxFiles:32768}),{cache,maxFiles:32768});
   const total=performance.now()-start;
   assert.equal(m.files.length,count);assert.equal(m.omitted.length,0);
   console.log(JSON.stringify({phase:i?'repeat':'first',files:m.files.length,reused:m.reused,ms:Math.round(total),rssMaxKib:process.resourceUsage().maxRSS}));
 }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})();

'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),stamp=new Date().toISOString().replaceAll(':','-');
const output=path.join(root,'evidence','fixtures-'+stamp);fs.mkdirSync(output,{recursive:true});
const results=[];
for(const lang of ['ts','py']){
 const original=path.join(root,'fixtures','fixture-'+lang);
 const target=path.join(root,'.runtime','reference-'+stamp,lang);fs.mkdirSync(target,{recursive:true});fs.cpSync(original,target,{recursive:true});
 const executable=lang==='ts'?process.execPath:process.env.PYTHON_BIN;
 if(!executable)throw Error('Set PYTHON_BIN to available Python3 interpreter');
 const args=lang==='ts'?['--test','test_checkout.ts']:['-m','unittest','-v'];
 const broken=cp.spawnSync(executable,args,{cwd:original,encoding:'utf8'});
 if(lang==='ts'){
  fs.writeFileSync(path.join(target,'discount.ts'),'export function discounted(cents:number,percent:number){return Math.round(cents*(100-percent)/100);}\n');
  fs.writeFileSync(path.join(target,'shipping.ts'),'export function shipping(cents:number){return cents>=5000?0:500;}\n');
 }else{
  fs.writeFileSync(path.join(target,'discount.py'),'def discounted(cents, percent):\n    return round(cents * (100-percent) / 100)\n');
  fs.writeFileSync(path.join(target,'shipping.py'),'def shipping(cents):\n    return 0 if cents >= 5000 else 500\n');
 }
 const fixed=cp.spawnSync(executable,args,{cwd:target,encoding:'utf8'});
 fs.writeFileSync(path.join(output,lang+'-broken.txt'),(broken.stdout||'')+(broken.stderr||''));
 fs.writeFileSync(path.join(output,lang+'-reference.txt'),(fixed.stdout||'')+(fixed.stderr||''));
 results.push({language:lang,command:[executable,...args],brokenExit:broken.status,referenceExit:fixed.status,expectedBrokenExit:1,expectedReferenceExit:0});
}
const report={timestamp:new Date().toISOString(),git_sha:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),platform:process.platform,architecture:process.arch,node:process.version,results};
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
if(results.some(r=>r.brokenExit!==1||r.referenceExit!==0))process.exitCode=1;

'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const patchFile=path.join(root,'patches/code-oss-mango-build.json');
function patchManifest(){return [{file:path.relative(root,patchFile).replaceAll('\\','/'),sha256:crypto.createHash('sha256').update(fs.readFileSync(patchFile)).digest('hex')}];}
function applyPatches(source){
  const patch=JSON.parse(fs.readFileSync(patchFile,'utf8').replace(/^\uFEFF/,''));
  const pin=JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json'),'utf8'));
  if(patch.upstreamCommit!==pin.commit)throw Error('Mango build patch targets a different upstream commit');
  const prepared=[];
  for(const entry of patch.files){
    const file=path.resolve(source,entry.path);
    if(!file.startsWith(path.resolve(source)+path.sep))throw Error('Patch target escapes source');
    let text=fs.readFileSync(file,'utf8');
    for(const edit of entry.replacements){
      const oldCount=text.split(edit.before).length-1,newCount=text.split(edit.after).length-1;
      // Require exactly one original or one already-patched context.
      if(oldCount===1&&newCount===0)text=text.replace(edit.before,edit.after);
      else if(oldCount!==0||newCount!==1)throw Error('Unexpected upstream patch context in '+entry.path);
    }
    prepared.push([file,text]);
  }
  for(const [file,text] of prepared)fs.writeFileSync(file,text);
  return patchManifest();
}
module.exports={applyPatches,patchManifest};
if(require.main===module){console.log(JSON.stringify(applyPatches(path.resolve(process.argv[2]||path.join(root,'vendor/code-oss')))));}

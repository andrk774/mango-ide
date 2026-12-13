'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const patchFile=path.join(root,'patches/code-oss-mango-build.json');
const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');
function overlayFile(entry){
  const file=path.resolve(path.dirname(patchFile),entry.overlay);
  if(!file.startsWith(path.dirname(patchFile)+path.sep)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('Invalid dependency overlay path');
  const data=fs.readFileSync(file);
  if(!(entry.originalSha256===null||/^[a-f0-9]{64}$/.test(entry.originalSha256))||sha256(data)!==entry.sha256)throw Error('Dependency overlay checksum mismatch: '+entry.path);
  return {file,data};
}
function patchManifest(){
  const patch=JSON.parse(fs.readFileSync(patchFile,'utf8').replace(/^\uFEFF/,''));
  return [{file:path.relative(root,patchFile).replaceAll('\\','/'),sha256:sha256(fs.readFileSync(patchFile))},...(patch.overlays||[]).map(entry=>{const {file,data}=overlayFile(entry);return {file:path.relative(root,file).replaceAll('\\','/'),sha256:sha256(data)};})];
}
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
  for(const entry of patch.overlays||[]){
    const file=path.resolve(source,entry.path);
    if(!file.startsWith(path.resolve(source)+path.sep))throw Error('Overlay target escapes source');
    const {data}=overlayFile(entry),current=fs.existsSync(file)?sha256(fs.readFileSync(file)):null;
    if(current!==entry.originalSha256&&current!==entry.sha256)throw Error('Unexpected dependency overlay source in '+entry.path);
    prepared.push([file,data]);
  }
  for(const [file,text] of prepared){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);}
  return patchManifest();
}
module.exports={applyPatches,patchManifest};
if(require.main===module){console.log(JSON.stringify(applyPatches(path.resolve(process.argv[2]||path.join(root,'vendor/code-oss')))));}

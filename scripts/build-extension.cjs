'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),stage=path.join(root,'vendor/code-oss/extensions/mango');
function run(args,cwd=root){const r=cp.spawnSync(process.execPath,args,{cwd,stdio:'inherit'});if(r.status!==0)process.exit(r.status||1);}
run([path.join(root,'scripts/build-brand.cjs')]);
fs.copyFileSync(path.join(root,'LICENSE'),path.join(stage,'LICENSE'));
fs.writeFileSync(path.join(stage,'.vscodeignore'),'test/**\n**/test/**\n**/evaluation/**\n**/node_modules/**\n**/.env*\n');
const artifact=path.join(root,'artifacts/development/mango-assistant-0.1.0.vsix');
fs.mkdirSync(path.dirname(artifact),{recursive:true});
run([path.join(root,'.runtime/build-tools/node_modules/@vscode/vsce/vsce'),'package','--no-dependencies','--allow-missing-repository','--no-rewrite-relative-links','--out',artifact],stage);
fs.writeFileSync(path.join(path.dirname(artifact),'SHA256SUMS'),crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex')+'  '+path.basename(artifact)+'\n');
console.log('Development extension only; this VSIX is not a standalone Mango IDE package.');

'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const artifact={packageVersion:'1.17.1',version:'15.0.1',file:'ripgrep-v15.0.1-x86_64-unknown-linux-musl.tar.gz',size:2303385,sha256:'4499958bfd5252df3d9e7504127fd448e4a14fbf2805ef4f14baaa1bcf775188',binarySha256:'193906679498de4d939345b937fa24e0e69a03c244bd70c859f5e41232713f21'};
artifact.url='https://github.com/microsoft/ripgrep-prebuilt/releases/download/v'+artifact.version+'/'+artifact.file;
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function run(binary,args){const r=cp.spawnSync(binary,args,{encoding:'utf8'});if(r.status!==0)throw Error(binary+' failed: '+(r.stderr||r.error?.message||r.status));return r.stdout;}
function prepare(source){
 if(process.platform!=='linux'||process.arch!=='x64')return;
 const cache=path.join(os.tmpdir(),'vscode-ripgrep-cache-'+artifact.packageVersion);fs.mkdirSync(cache,{recursive:true});const archive=path.join(cache,artifact.file);
 if(!fs.existsSync(archive)||hash(archive)!==artifact.sha256)run('curl',['--fail','--location','--retry','2','--max-time','180',artifact.url,'--output',archive]);
 if(fs.statSync(archive).size!==artifact.size||hash(archive)!==artifact.sha256)throw Error('Linux ripgrep archive checksum mismatch');
 if(run('tar',['-tzf',archive]).trim()!=='rg')throw Error('Unexpected Linux ripgrep archive layout');
 const pkg=path.join(source,'node_modules/.pnpm/@vscode+ripgrep@'+artifact.packageVersion+'/node_modules/@vscode/ripgrep');
 if(fs.existsSync(pkg)){
  if(!fs.realpathSync(pkg).startsWith(fs.realpathSync(source)+path.sep))throw Error('Unsafe ripgrep package path');
  const bin=path.join(pkg,'bin');fs.mkdirSync(bin,{recursive:true});run('tar',['-xzf',archive,'-C',bin]);validate(path.join(bin,'rg'));
 }
 fs.mkdirSync(path.join(root,'evidence'),{recursive:true});fs.writeFileSync(path.join(root,'evidence/linux-ripgrep-artifact.json'),JSON.stringify({...artifact,authority:'Official GitHub release asset digest verified 2026-12-02; pinned direct download'},null,2)+'\n');
}
function validate(binary){if(!fs.existsSync(binary)||hash(binary)!==artifact.binarySha256)throw Error('Linux ripgrep binary checksum mismatch');if(!run(binary,['--version']).startsWith('ripgrep 15.0.'))throw Error('Linux ripgrep did not execute');}
module.exports={prepare,validate};

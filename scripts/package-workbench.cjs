'use strict';
// Package the extension without claiming to build or test the standalone editor.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'extensions/mango'),stage=path.join(root,'.runtime/workbench-package');
if(fs.existsSync(stage)){if(fs.lstatSync(stage).isSymbolicLink())throw Error('Unexpected staging link');fs.rmSync(stage,{recursive:true});}
fs.mkdirSync(stage,{recursive:true});
for(const entry of fs.readdirSync(source,{withFileTypes:true})){
  if(entry.isFile()&&(/\.js$/.test(entry.name)||['package.json','package-lock.json','README.md'].includes(entry.name))||entry.isDirectory()&&['media','node_modules'].includes(entry.name))fs.cpSync(path.join(source,entry.name),path.join(stage,entry.name),{recursive:true});
}
fs.copyFileSync(path.join(root,'LICENSE'),path.join(stage,'LICENSE.txt'));
fs.mkdirSync(path.join(stage,'core'));
for(const file of fs.readdirSync(path.join(root,'packages/core')))if(file.endsWith('.cjs'))fs.copyFileSync(path.join(root,'packages/core',file),path.join(stage,'core',file));
fs.writeFileSync(path.join(stage,'.vscodeignore'),'**/test/**\n**/evaluation/**\n**/*.log\n**/node_modules/.bin/**\n**/.env*\npackage-lock.json\n');
const version=JSON.parse(fs.readFileSync(path.join(stage,'package.json'))).version,target=process.platform+'-'+process.arch;
const directory=path.join(root,'artifacts/development'),output=path.join(directory,`mango-assistant-${version}-${target}.vsix`);fs.mkdirSync(directory,{recursive:true});
const result=cp.spawnSync(process.execPath,[path.join(root,'node_modules/@vscode/vsce/vsce'),'package','--target',target,'--dependencies','--no-yarn','--allow-missing-repository','--no-rewrite-relative-links','--out',output],{cwd:stage,stdio:'inherit'});
if(result.status!==0)process.exit(result.status||1);
const sha256=crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex');
fs.writeFileSync(output+'.sha256',sha256+'  '+path.basename(output)+'\n');
fs.writeFileSync(output+'.json',JSON.stringify({kind:'development-extension',standaloneEditor:false,version,target,sha256,commit:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),dirty:!!cp.execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim()},null,2)+'\n');
console.log('Built development VSIX; standalone Mango IDE installation and acceptance remain separate.');

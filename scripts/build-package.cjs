'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const target={win32:'win32-x64',linux:'linux-x64',darwin:'darwin-arm64'}[process.platform];
if(!target||process.arch!==(process.platform==='darwin'?'arm64':'x64'))throw Error('Native target mismatch');
const application=path.join(root,'vendor','VSCode-'+target),out=path.join(root,'artifacts',target);
const sourcePatches=require('./build-patches.cjs').patchManifest();
fs.mkdirSync(out,{recursive:true});
if(!fs.existsSync(application))throw Error('Build native application first');
function run(cmd,args){const r=cp.spawnSync(cmd,args,{stdio:'inherit'});if(r.status!==0)throw Error(cmd+' packaging failed');}
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
if(process.platform==='win32'){
 for(const exe of files(path.join(source,'.build/win32-x64/user-setup')).filter(x=>x.endsWith('.exe')))fs.copyFileSync(exe,path.join(out,path.basename(exe)));
 // Portable profile remains isolated inside its data directory, with no VS Code profile reuse.
 fs.mkdirSync(path.join(application,'data'),{recursive:true});
 const quote=s=>"'"+s.replaceAll("'","''")+"'";
 run('powershell.exe',['-NoProfile','-Command','Compress-Archive -LiteralPath '+quote(application)+' -DestinationPath '+quote(path.join(out,'Mango-IDE-win32-x64.zip'))+' -Force']);
}else if(process.platform==='linux'){
 for(const deb of files(path.join(source,'.build/linux/deb')).filter(x=>x.endsWith('.deb')))fs.copyFileSync(deb,path.join(out,path.basename(deb)));
 run('tar',['-czf',path.join(out,'Mango-IDE-linux-x64.tar.gz'),'-C',path.dirname(application),path.basename(application)]);
}else run('hdiutil',['create','-volname','Mango IDE','-srcfolder',application,'-ov','-format','UDZO',path.join(out,'Mango-IDE-darwin-arm64.dmg')]);
const entries=files(out).filter(x=>!x.endsWith('SHA256SUMS')&&!x.endsWith('manifest.json')).map(file=>({file:path.basename(file),sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}));
if(!entries.length)throw Error('No packages produced');
for(const extension of (process.platform==='win32'?['.exe','.zip']:process.platform==='linux'?['.deb','.tar.gz']:['.dmg']))if(!entries.some(e=>e.file.endsWith(extension)))throw Error('Missing required package '+extension);
fs.writeFileSync(path.join(out,'SHA256SUMS'),entries.map(e=>e.sha256+'  '+e.file).join('\n')+'\n');
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({mangoVersion:'0.1.0',mangoCommit:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),dirty:!!cp.execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim(),upstream:JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json'))),sourcePatches,platform:process.platform,arch:process.arch,node:process.version,signed:false,packages:entries},null,2)+'\n');

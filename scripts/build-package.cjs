'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const target={win32:'win32-x64',linux:'linux-x64',darwin:'darwin-arm64'}[process.platform];
if(!target||process.arch!==(process.platform==='darwin'?'arm64':'x64'))throw Error('Native target mismatch');
const application=path.join(root,'vendor','VSCode-'+target),out=path.join(root,'artifacts',target);
const sourcePatches=require('./build-patches.cjs').patchManifest();
const compileCacheMetadata={};
const signing=require('./windows-signing.cjs'), signConfig=signing.configuration();
let signatureEvidence=null;
if(process.platform==='linux'||process.platform==='darwin'){
 const product=JSON.parse(fs.readFileSync(path.join(source,'product.json')));
 if(product.quality)throw Error('OSS packaging expects no distribution quality flag');
 if(process.platform==='linux'){
   const cache=path.join(application,'resources/app/node-compile-cache');
   if(fs.existsSync(cache)&&fs.readdirSync(cache).length)throw Error('Unexpected Linux pre-generated Node compile cache');
 }
 // macOS verifies the bundle directly and repeats the check on the mounted image.
 compileCacheMetadata.compileCacheGenerated=false;
 compileCacheMetadata.compileCachePolicy='upstream-oss-no-precompile';
}
if(fs.existsSync(out)&&fs.readdirSync(out).length)throw Error('Package output must be empty; use a clean build directory to avoid including stale or unsigned artifacts');
fs.mkdirSync(out,{recursive:true});
if(!fs.existsSync(application))throw Error('Build native application first');
function run(cmd,args){const r=cp.spawnSync(cmd,args,{stdio:'inherit'});if(r.status!==0)throw Error(cmd+' packaging failed');}
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
if(process.platform==='win32'){
 if(signConfig.enabled)signatureEvidence={application:signing.verify(application),installer:signing.verify(path.join(source,'.build/win32-x64/user-setup'))};
 for(const exe of files(path.join(source,'.build/win32-x64/user-setup')).filter(x=>x.endsWith('.exe')))fs.copyFileSync(exe,path.join(out,path.basename(exe)));
 // Portable profile remains isolated inside its data directory, with no VS Code profile reuse.
 const portableData=path.join(application,'data');
 fs.mkdirSync(portableData,{recursive:true});
 if(fs.readdirSync(portableData).length)throw Error('Portable staging data must be empty; never package a test or user profile');
 const quote=s=>"'"+s.replaceAll("'","''")+"'";
 const zip=path.join(out,'Mango-IDE-win32-x64.zip');if(fs.existsSync(zip))fs.unlinkSync(zip);
 // Files at archive root; .NET includes hidden files and the empty portable data/ directory.
 run('powershell.exe',['-NoProfile','-Command',"Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory("+quote(application)+','+quote(zip)+",[System.IO.Compression.CompressionLevel]::Optimal,$false)"]);
}else if(process.platform==='linux'){
 for(const deb of files(path.join(source,'.build/linux/deb')).filter(x=>x.endsWith('.deb')))fs.copyFileSync(deb,path.join(out,path.basename(deb)));
 run('tar',['-czf',path.join(out,'Mango-IDE-linux-x64.tar.gz'),'-C',path.dirname(application),path.basename(application)]);
}else require('./macos-dmg.cjs').create(application,path.join(out,'Mango-IDE-darwin-arm64.dmg'));
const entries=files(out).filter(x=>!x.endsWith('SHA256SUMS')&&!x.endsWith('manifest.json')).map(file=>({file:path.basename(file),sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}));
if(!entries.length)throw Error('No packages produced');
for(const extension of (process.platform==='win32'?['.exe','.zip']:process.platform==='linux'?['.deb','.tar.gz']:['.dmg']))if(!entries.some(e=>e.file.endsWith(extension)))throw Error('Missing required package '+extension);
fs.writeFileSync(path.join(out,'SHA256SUMS'),entries.map(e=>e.sha256+'  '+e.file).join('\n')+'\n');
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({mangoVersion:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version,mangoCommit:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),dirty:!!cp.execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim(),upstream:JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json'))),sourcePatches,...compileCacheMetadata,platform:process.platform,arch:process.arch,node:process.version,signed:!!signatureEvidence,signatureEvidence,packages:entries},null,2)+'\n');

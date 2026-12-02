'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const artifact={packageVersion:'1.17.1',version:'15.0.1',reportedVersion:'ripgrep 15.0.0 (rev 3a612f88b8)',binarySha256:'f9dde63498b3193f098355dbec97af99dc4f6b8fa0df5ed04114a03012c042cb',file:'ripgrep-v15.0.1-x86_64-pc-windows-msvc.zip',sha256:'bd28761f4918ea8fcb7a95f636b4422a915d55af268d9805be82d8ce0fdfc823',size:2042875};
artifact.url='https://github.com/microsoft/ripgrep-prebuilt/releases/download/v'+artifact.version+'/'+artifact.file;
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function run(binary,args,options={}){const r=cp.spawnSync(binary,args,{stdio:'inherit',windowsHide:true,...options});if(r.status!==0)throw Error(binary+' failed: '+r.status);return r;}
function prepare(source){
 if(process.platform!=='win32'||process.arch!=='x64')return;
 const directory=path.join(root,'.runtime/downloads');fs.mkdirSync(directory,{recursive:true});
 const archive=path.join(directory,artifact.file);
 if(!fs.existsSync(archive)||hash(archive)!==artifact.sha256){run('curl.exe',['--location','--fail','--retry','2','--max-time','180',artifact.url,'--output',archive]);}
 if(fs.statSync(archive).size!==artifact.size||hash(archive)!==artifact.sha256)throw Error('Official ripgrep archive checksum mismatch');
 const cache=path.join(os.tmpdir(),'vscode-ripgrep-cache-'+artifact.packageVersion);fs.mkdirSync(cache,{recursive:true});fs.copyFileSync(archive,path.join(cache,artifact.file));
 // The upstream installer mistakes an empty bin directory left by failure for success.
 // Restore the exact verified artifact before retry, without changing package code.
 const packageDir=path.join(source,'node_modules/.pnpm/@vscode+ripgrep@'+artifact.packageVersion+'/node_modules/@vscode/ripgrep');
 if(fs.existsSync(packageDir)){
  if(!fs.realpathSync(packageDir).startsWith(fs.realpathSync(source)+path.sep))throw Error('Unexpected ripgrep package location');
  const pkg=JSON.parse(fs.readFileSync(path.join(packageDir,'package.json'),'utf8'));
  if(pkg.version!==artifact.packageVersion)throw Error('Unexpected ripgrep package version');
  const bin=path.join(packageDir,'bin');fs.mkdirSync(bin,{recursive:true});
  run('powershell.exe',['-NoProfile','-Command',"$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=[System.IO.Compression.ZipFile]::OpenRead($env:MANGO_RG_ARCHIVE); try { if ($zip.Entries.Count -ne 1 -or $zip.Entries[0].FullName -ne 'rg.exe') { throw 'Unexpected archive layout' }; [System.IO.Compression.ZipFileExtensions]::ExtractToFile($zip.Entries[0],$env:MANGO_RG_BINARY,$true) } finally { $zip.Dispose() }"],{env:{...process.env,MANGO_RG_ARCHIVE:archive,MANGO_RG_BINARY:path.join(bin,'rg.exe')}});
  validate(path.join(bin,'rg.exe'));
 }
 fs.writeFileSync(path.join(root,'evidence/windows-ripgrep-artifact.json'),JSON.stringify({...artifact,verifiedAt:new Date().toISOString(),authority:'Official microsoft/ripgrep-prebuilt v15.0.1 release metadata digest; direct release download',scope:'Verified dependency artifact; not final editor search acceptance'},null,2)+'\n');
}
function validate(binary){if(!fs.existsSync(binary))throw Error('Required ripgrep binary missing; an empty bin directory is not success');if(hash(binary)!==artifact.binarySha256)throw Error('Required ripgrep binary checksum mismatch');const r=cp.spawnSync(binary,['--version'],{encoding:'utf8',windowsHide:true});if(r.status!==0||r.stdout.split(/\r?\n/)[0]!==artifact.reportedVersion)throw Error('Unexpected or unusable ripgrep binary: '+r.stdout);console.log(r.stdout.split(/\r?\n/)[0]);}
module.exports={prepare,validate};
if(require.main===module)prepare(path.join(root,'vendor/code-oss'));

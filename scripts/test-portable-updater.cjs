'use strict';
// A disposable copy of this build; never touches an installed/user editor.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os'),assert=require('node:assert/strict');
const updater=require('../extensions/mango/portable-update');
async function main(){
 const root=path.resolve(__dirname,'..'),target=process.platform+'-'+process.arch;
 const archive=path.join(root,'artifacts',target,'Mango-IDE-'+target+(process.platform==='win32'?'.zip':'.tar.gz'));
 const manifest=JSON.parse(await fs.readFile(path.join(path.dirname(archive),'manifest.json'),'utf8'));
 const sha256=manifest.packages.find(p=>p.file===path.basename(archive))?.sha256;assert(sha256,'package checksum required');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mango-portable-acceptance-')),installation=path.join(directory,'editor');
 const report={scope:'Disposable copy of the current native candidate; CLI startup and profile continuity, not an old-release migration or user installation',target,commit:manifest.mangoCommit,checks:[],status:'FAIL'};
 try{
  await fs.cp(path.join(root,'vendor','VSCode-'+target),installation,{recursive:true,preserveTimestamps:true});
  await fs.mkdir(path.join(installation,'data'),{recursive:true});
  const profile=path.join(installation,'data','synthetic-settings.json');await fs.writeFile(profile,JSON.stringify({history:['resume'],budget:.25,theme:'dark'}));
  const original=await fs.readFile(profile);
  const prepared=await updater.prepare({installation,archive,sha256});
  const applied=await updater.apply(prepared.journal);assert.equal(applied.state,'installed');assert(applied.health.cli);assert.deepEqual(await fs.readFile(profile),original);report.checks.push('verified_archive_apply_native_cli_profile_preserved');
  await fs.writeFile(profile,'later settings');const restored=await updater.rollback(prepared.journal);assert.equal(restored.state,'rolled_back');assert(restored.health.cli);assert.equal(await fs.readFile(profile,'utf8'),'later settings');report.checks.push('rollback_native_cli_latest_profile_preserved');report.status='PASS';
 }catch(error){report.error=String(error.stack);throw error;}
 finally{await fs.mkdir(path.join(root,'evidence'),{recursive:true});await fs.writeFile(path.join(root,'evidence','portable-updater-'+target+'.json'),JSON.stringify(report,null,2));await fs.rm(directory,{recursive:true,force:true});}
 console.log('PASS: native portable updater, CLI startup and rollback in a disposable profile.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {capturePermissions,restorePermissions}=require('../file-metadata');
test('Windows delete checkpoint restores explicit ACL including Unicode paths without elevation',{skip:process.platform!=='win32'},async()=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'mango-acl-')));
 try{
  const name='日本語 café.txt',file=path.join(root,name);await fs.writeFile(file,'protected\r\n');cp.execFileSync('icacls.exe',[file,'/inheritance:d'],{windowsHide:true});
  const before=await capturePermissions(root,name);assert.match(before.sddl,/D:P/);await fs.unlink(file);await fs.writeFile(file,'protected\r\n');const inherited=await capturePermissions(root,name);assert.notEqual(inherited.sddl,before.sddl);
  await restorePermissions(root,name,before);assert.deepEqual(await capturePermissions(root,name),before);
  await assert.rejects(capturePermissions(root,'../escape.txt'));
  await fs.link(file,path.join(root,'linked.txt'));await assert.rejects(capturePermissions(root,'linked.txt'),/Ссылки/);await fs.unlink(path.join(root,'linked.txt'));
  await assert.rejects(restorePermissions(root,name,{version:1,sddl:'invalid descriptor'}));assert.deepEqual(await capturePermissions(root,name),before);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

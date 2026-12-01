const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {hash}=require('../policy');
const {stagedRename,recoverRename}=require('../rename');

async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mango-rename-'));
  await fs.writeFile(path.join(root,'sample.py'),'original');
  let calls=0,failAt=0;
  const vscode={Uri:{file:fsPath=>({fsPath})},WorkspaceEdit:class{renameFile(from,to){this.from=from;this.to=to;}},workspace:{textDocuments:[],fs:{async rename(from,to){calls++;if(calls===failAt)throw Error('Rename interrupted; recovery required');await fs.rename(from.fsPath,to.fsPath);}}}};
  return {root,vscode,get calls(){return calls;},fail(n){failAt=n;},cleanup:()=>fs.rm(root,{recursive:true,force:true})};
}
test('case rename uses distinct awaited filesystem stages and recovery restores exact original spelling',async()=>{
  const f=await fixture();const saved=[];try{
    const record=await stagedRename(f.vscode,f.root,'sample.py','Sample.py',hash('original'),null,async r=>saved.push({...r}));
    assert.equal(f.calls,2);assert.deepEqual(saved.map(r=>r.stage),['prepared','temporary','complete']);
    assert.deepEqual(await fs.readdir(f.root),['Sample.py']);
    await recoverRename(f.vscode,f.root,record,async()=>{});
    assert.deepEqual(await fs.readdir(f.root),['sample.py']);
    assert.equal(await fs.readFile(path.join(f.root,'sample.py'),'utf8'),'original');
  }finally{await f.cleanup();}
});
test('interruption between rename stages leaves a recoverable checkpoint',async()=>{
  const f=await fixture();let checkpoint;try{
    f.fail(2);
    await assert.rejects(stagedRename(f.vscode,f.root,'sample.py','Sample.py',hash('original'),null,async r=>checkpoint={...r}),/recovery required/);
    assert.equal(checkpoint.stage,'temporary');
    assert.deepEqual(await fs.readdir(f.root),[checkpoint.temp]);
    await recoverRename(f.vscode,f.root,checkpoint,async()=>{});
    assert.deepEqual(await fs.readdir(f.root),['sample.py']);
  }finally{await f.cleanup();}
});
test('recovery preserves post-crash user changes and occupied original target',async()=>{
  const f=await fixture();try{
    const record=await stagedRename(f.vscode,f.root,'sample.py','Sample.py',hash('original'),null,async()=>{});
    await fs.writeFile(path.join(f.root,'Sample.py'),'user change');
    await assert.rejects(recoverRename(f.vscode,f.root,record,async()=>{}),/content conflict/);
    assert.equal(await fs.readFile(path.join(f.root,'Sample.py'),'utf8'),'user change');
    await fs.writeFile(path.join(f.root,'Sample.py'),'original');
    await fs.writeFile(path.join(f.root,record.temp),'other file');
    await assert.rejects(recoverRename(f.vscode,f.root,record,async()=>{}),/Ambiguous/);
    assert.equal(await fs.readFile(path.join(f.root,record.temp),'utf8'),'other file');
  }finally{await f.cleanup();}
});

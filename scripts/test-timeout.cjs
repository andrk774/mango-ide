'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {DockerExecutor}=require('../packages/core/executor.cjs');
async function main(){
 const root=path.resolve(__dirname,'..'),folder=path.join(root,'.runtime','timeout-'+Date.now());
 await fs.mkdir(folder,{recursive:true});
 await fs.writeFile(path.join(folder,'probe.py'),'import subprocess,time\nsubprocess.Popen(["python","-c","import time;time.sleep(300)"])\ntime.sleep(300)\n');
 const executor=new DockerExecutor({docker:process.env.DOCKER_BIN||'docker',images:{python:'python@sha256:593bd06efe90efa80dc4eee3948be7c0fde4134606dd40d8dd8dbcade98e669c'},timeoutMs:120000});
 const result=await executor.run({root:folder,language:'python',command:['python','probe.py']});
 const report={timestamp:new Date().toISOString(),host:process.platform,architecture:process.arch,scope:'actual Docker120s timeout with child process; not packaged IDE D13',result};
 const file=path.join(root,'evidence','timeout120-'+Date.now()+'.json');
 await fs.writeFile(file,JSON.stringify(report,null,2)+'\n');
 assert.equal(result.reason,'timeout');assert.equal(result.passed,false);assert(result.durationMs>=120000&&result.durationMs<125000);
 console.log(JSON.stringify({evidence:file,durationMs:result.durationMs,status:'PASS'}));
}main().catch(e=>{console.error(e.message);process.exitCode=1;});

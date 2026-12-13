'use strict';
const fs=require('node:fs/promises');
async function main(){
 const [action,journal,flag,pid]=process.argv.slice(2);if(!['apply','rollback','recover'].includes(action)||!journal||!['--wait-pid','--editor-closed'].includes(flag))throw Error('Usage: portable-update-cli.js apply|rollback|recover <journal> --wait-pid <PID> | --editor-closed');
 const updater=require('./portable-update');if(flag==='--wait-pid')await updater.waitForExit(Number(pid));
 const result=action==='apply'?await updater.apply(journal):await updater.rollback(journal,{recover:action==='recover'});
 await fs.writeFile(journal+'.result.json',JSON.stringify(result,null,2),{mode:0o600});console.log('Mango update:',result.state);
}
if(require.main===module)main().catch(async e=>{const journal=process.argv[3];if(journal)await fs.writeFile(journal+'.error.txt',String(e.message),{mode:0o600}).catch(()=>{});console.error(e.message);process.exitCode=1;});
module.exports={main};

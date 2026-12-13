'use strict';
const crypto=require('node:crypto');
async function readRules(workspace,paths=[]){
  if(!Array.isArray(paths)||paths.length>4||new Set(paths).size!==paths.length||paths.some(p=>typeof p!=='string'))throw Error('Select up to four distinct project rule files');
  const rules=[];let size=0;
  for(const name of paths){const file=await workspace.read(name);size+=Buffer.byteLength(file.text);if(size>8192)throw Error('Project rules exceed 8 KiB');rules.push({...file,textSha256:crypto.createHash('sha256').update(file.text).digest('hex')});}
  return rules;
}
const isRulePath=(name,paths=[])=>typeof name==='string'&&paths.some(p=>p.toLowerCase()===name.toLowerCase());
module.exports={readRules,isRulePath};

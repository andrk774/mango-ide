'use strict';
const crypto=require('node:crypto');
const {Workspace}=require('./workspace.cjs');
// Match the text snapshot DockerExecutor sends, including current editor overlays.
async function checkSnapshot(config){
 const workspace=new Workspace(config.root,{buffers:config.buffers,secrets:[config.apiKey],maxBytes:100*1024*1024});
 const files={};let bytes=0;
 for(const p of await workspace.list()){const data=await workspace.read(p);bytes+=Buffer.byteLength(data.text);if(bytes>100*1024*1024)throw Error('Check snapshot exceeds limit');files[p]=Buffer.from(data.text).toString('base64');}
 return crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex');
}
module.exports={checkSnapshot};

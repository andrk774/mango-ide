'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../fixtures'),manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
for(const item of manifest.files){if(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,item.path))).digest('hex')!==item.sha256)throw Error('Fixture changed: '+item.path);}
console.log(JSON.stringify({status:'PASS',files:manifest.files.length,scope:'fixture bytes only; not full D01 scenario acceptance'}));

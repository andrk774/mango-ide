'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const root=path.resolve(__dirname,'..');
try{
 const data=JSON.parse(fs.readFileSync(path.join(root,'acceptance.json'),'utf8'));
 const required=['D01:shared','D20:reference-windows-x64'];
 for(let n=2;n<=19;n++)for(const p of ['windows-x64','linux-x64','darwin-arm64'])required.push(`D${String(n).padStart(2,'0')}:${p}`);
 for(const [id,p] of [['R01','windows-x64'],['R02','darwin-arm64'],['R03','all']])required.push(`${id}:${p}`);
 const seen=new Set();let failed=0;
 for(const r of data.results){
  const key=`${r.id}:${r.platform}`;if(seen.has(key)||!required.includes(key))throw Error('Duplicate or unknown criterion '+key);seen.add(key);
  for(const field of ['status','threshold','observed','command','evidence','git_sha','environment','run_id','timestamp'])if(!(field in r))throw Error('Missing field '+key+':'+field);
  if(!['PASS','FAIL','BLOCKED'].includes(r.status))throw Error('Invalid status '+key);
  if(r.status==='BLOCKED'&&(!r.blocker||!r.unblock))throw Error('Missing concrete blocker '+key);
  if(r.status!=='PASS'){failed++;continue;}
  if(!/^[a-f0-9]{40}$/.test(r.git_sha)||!r.command||!r.run_id||!r.evidence.length)throw Error('Incomplete PASS '+key);
  for(const e of r.evidence){const target=path.resolve(root,e.path);if(path.relative(root,target).startsWith('..')||!e.sha256||crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==e.sha256)throw Error('Evidence mismatch '+key);}
 }
 if(seen.size!==required.length)throw Error('Missing mandatory criterion');
 const technicalComplete=data.results.filter(r=>r.id.startsWith('D')).every(r=>r.status==='PASS');
 const releaseComplete=technicalComplete&&data.results.filter(r=>r.id.startsWith('R')).every(r=>r.status==='PASS');
 console.log(JSON.stringify({technical:data.results.filter(r=>r.id.startsWith('D')).reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{}),release:data.results.filter(r=>r.id.startsWith('R')).map(r=>({id:r.id,status:r.status})),technicalComplete,releaseComplete}));
 process.exitCode=(process.argv.includes('--release')?releaseComplete:technicalComplete)?0:1;
}catch(error){console.error(error.message);process.exitCode=2;}

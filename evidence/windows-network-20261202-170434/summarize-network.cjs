'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const [work,out,zipSha256]=process.argv.slice(2),parse=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const file=path.join(work,'netlog.json'),net=parse(file),probe=parse(path.join(out,'probe.json'));
assert.equal(probe.status,'PASS');assert(Array.isArray(net.events));
const names=Object.fromEntries(Object.entries(net.constants.logEventTypes).map(([k,v])=>[v,k]));
const addresses=[];
for(const e of net.events){const p=e.params||{};for(const key of ['url','original_url','host','hostname','destination','address']){const value=p[key];if(typeof value!=='string')continue;let address=value;try{const u=new URL(value);address=u.origin+u.pathname;}catch{address=value.split('?')[0];}addresses.push({time:e.time,sourceId:e.source.id,type:names[e.type]||e.type,field:key,address,netError:p.net_error});}}
assert(addresses.some(e=>e.address.includes('/chromium-control')),'Chromium trace control absent');
assert(probe.events.some(e=>e.transport==='undici'&&e.path==='/node-control'),'Node observer control absent');
const external=addresses.filter(e=>/^https?:/.test(e.address)&&!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(e.address));
const nodeExternal=probe.events.filter(e=>e.origin&&!/^http:\/\/127\.0\.0\.1:/.test(e.origin));
const nonLoopbackSockets=addresses.filter(e=>e.field==='address'&&!/^(127\.|\[::1\])/.test(e.address));
const socketAssessment=nonLoopbackSockets.map(e=>{
 const events=net.events.filter(x=>x.source.id===e.sourceId);
 const sent=events.some(x=>/BYTES_SENT|SEND/.test(names[x.type]||''));
 const failed=events.some(x=>x.params?.net_error===-109);
 const knownProbe=e.address==='[2001:4860:4860::8888]:443'&&failed&&!sent;
 return {...e,classification:knownProbe?'Chromium IPv6 route probe, failed locally; no send event on this source':'UNEXPLAINED',sendEventObserved:sent,reference:knownProbe?'https://github.com/chromium/chromium/blob/main/net/dns/README.md':undefined};
});
const report={status:external.length||nodeExternal.length||socketAssessment.some(e=>e.classification==='UNEXPLAINED')?'REVIEW_REQUIRED':'PASS_OBSERVED_SCOPE',zipSha256,startedAt:probe.startedAt,completedAt:probe.completedAt,chromiumEvents:net.events.length,addresses,externalHttp:external,nodeExternal,socketAssessment,controls:probe.checks,netlogSha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),rawNetlog:file,scope:probe.scope,limitations:['Chromium netlog does not capture all native or Node socket APIs. Undici diagnostics begin at observer activation.','Fresh-profile startup and Mango panel only; GitHub sign-in and paid OpenAI traffic have separate earlier evidence.','Not an exhaustive OS packet capture, remote CI, or proof of zero possible egress.']};
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({status:report.status,chromiumEvents:report.chromiumEvents,externalHttp:external.length,nodeExternal:nodeExternal.length,nonLoopbackSocketEvents:socketAssessment.length}));

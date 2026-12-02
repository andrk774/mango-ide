'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const parse=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const ROUTE_ADDRESS='[2001:4860:4860::8888]:443',REFERENCE='https://github.com/chromium/chromium/blob/main/net/dns/README.md#ipv6-and-connectivity';
const loopback=value=>{let host=value;try{if(/^https?:\/\//.test(value))host=new URL(value).hostname;else if(value.startsWith('['))host=value.slice(1,value.indexOf(']'));else if(/:\d+$/.test(value))host=value.replace(/:\d+$/,'');}catch{return false;}host=host.replace(/^\[|\]$/g,'');return host==='localhost'||host==='::1'||(require('node:net').isIP(host)===4&&host.startsWith('127.'));};
function analyze(net,probe){
 assert.equal(probe.status,'PASS');assert(Array.isArray(net.events));
 const names=Object.fromEntries(Object.entries(net.constants.logEventTypes).map(([k,v])=>[v,k]));
 const events=net.events.map((e,index)=>({...e,index,type:names[e.type]||String(e.type)})),sources=new Map(),addresses=[];
 for(const e of events){if(!sources.has(e.source.id))sources.set(e.source.id,[]);sources.get(e.source.id).push(e);const p=e.params||{};for(const field of ['url','original_url','host','hostname','destination','address']){const value=p[field];if(typeof value!=='string')continue;let address=value;try{const u=new URL(value);address=u.origin+u.pathname;}catch{address=value.split('?')[0];}addresses.push({time:e.time,sourceId:e.source.id,type:e.type,field,address,netError:p.net_error});}}
 assert(addresses.some(e=>e.address.includes('/chromium-control')),'Chromium trace control absent');
 assert(probe.events.some(e=>e.transport==='undici'&&e.path==='/node-control'),'Node observer control absent');
 const sends=events.filter(e=>/BYTES_SENT|SEND/.test(e.type)),routeProbes=[];
 const parentOf=id=>{const links=(sources.get(id)||[]).filter(e=>e.type==='SOCKET_ALIVE'&&e.phase===1&&Number.isInteger(e.params?.source_dependency?.id));return links.length===1?links[0].params.source_dependency.id:undefined;};
 for(const start of events.filter(e=>e.type==='UDP_CONNECT'&&e.phase===1&&e.params?.address===ROUTE_ADDRESS)){
  const udpId=start.source.id,socketId=parentOf(udpId),resolverId=parentOf(socketId);if(socketId===undefined||resolverId===undefined||new Set([udpId,socketId,resolverId]).size!==3)continue;
  const udp=sources.get(udpId)||[],socket=sources.get(socketId)||[],end=udp.find(e=>e.type==='UDP_CONNECT'&&e.phase===2&&e.index>start.index),connect=socket.find(e=>e.type==='SOCKET_CONNECT'&&e.params?.address===ROUTE_ADDRESS&&e.index>=start.index);
  if(!end||!connect)continue;
  const reach=(sources.get(resolverId)||[]).find(e=>e.type==='HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK'&&e.params?.cached===false&&typeof e.params.ipv6_available==='boolean'&&e.index>end.index&&e.index>connect.index);if(!reach)continue;
  const group=[...udp,...socket];if(group.some(e=>/BYTES_SENT|SEND/.test(e.type)))continue;
  if(![udp,socket].every(es=>es.some(e=>e.type==='SOCKET_ALIVE'&&e.phase===2&&e.index>start.index&&e.index<reach.index)))continue;
  // No other remote endpoint or address-bearing event is folded into this exception.
  const groupAddresses=addresses.filter(e=>e.sourceId===udpId||e.sourceId===socketId);
  if(groupAddresses.some(e=>e.field!=='address'||!((e.sourceId===udpId&&e.type==='UDP_CONNECT'&&e.address===ROUTE_ADDRESS)||(e.sourceId===socketId&&e.type==='SOCKET_CONNECT'&&e.address===ROUTE_ADDRESS)||(e.sourceId===udpId&&e.type==='UDP_LOCAL_ADDRESS'))))continue;
  const error=end.params?.net_error??connect.params?.net_error??0;if((error===0)!==reach.params.ipv6_available)continue;
  routeProbes.push({udpSourceId:udpId,socketSourceId:socketId,resolverSourceId:resolverId,address:ROUTE_ADDRESS,ipv6Available:reach.params.ipv6_available,netError:error,sendEventObserved:false,reference:REFERENCE});
 }
 const external=addresses.filter(e=>/^https?:/.test(e.address)&&!loopback(e.address));
 const nodeExternal=probe.events.filter(e=>e.origin&&!loopback(e.origin));
 const socketAssessment=addresses.filter(e=>e.field==='address'&&!loopback(e.address)).map(e=>{
  const route=routeProbes.find(p=>p.udpSourceId===e.sourceId||p.socketSourceId===e.sourceId),sent=sends.some(x=>x.source.id===e.sourceId);
  return {...e,classification:route?(e.type==='UDP_LOCAL_ADDRESS'?'Local address selected for correlated Chromium IPv6 route probe':'Correlated Chromium IPv6 route probe; no send event observed'):'UNEXPLAINED',sendEventObserved:sent,routeProbe:route};
 });
 // A send cannot become PASS simply because its source omitted an address field.
 const unexplainedSendEvents=sends.filter(e=>{const endpoints=addresses.filter(a=>a.sourceId===e.source.id&&a.type!=='UDP_LOCAL_ADDRESS');return !endpoints.length||endpoints.some(a=>!loopback(a.address));}).map(e=>({time:e.time,sourceId:e.source.id,type:e.type}));
 const status=external.length||nodeExternal.length||unexplainedSendEvents.length||socketAssessment.some(e=>e.classification==='UNEXPLAINED')?'REVIEW_REQUIRED':'PASS_OBSERVED_SCOPE';
 return {status,startedAt:probe.startedAt,completedAt:probe.completedAt,chromiumEvents:net.events.length,addresses,externalHttp:external,nodeExternal,socketAssessment,routeProbes,unexplainedSendEvents,controls:probe.checks,scope:probe.scope,limitations:['Chromium netlog does not capture all native or Node socket APIs. Undici diagnostics begin at observer activation.','Fresh-profile startup and Mango panel only; GitHub sign-in and paid OpenAI traffic have separate earlier evidence.','Route-probe classification is an inference from correlated NetLog events and Chromium documentation, not OS packet capture.','Not an exhaustive OS packet capture, remote CI, or proof of zero possible egress.']};
}
module.exports={analyze};
if(require.main===module){
 const [work,out,zipSha256,...args]=process.argv.slice(2),option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
 const file=path.join(work,'netlog.json'),report={...analyze(parse(file),parse(path.join(out,'probe.json'))),zipSha256,netlogSha256:hash(fs.readFileSync(file)),rawNetlog:file,analysis:{analyzerSha256:hash(fs.readFileSync(__filename)),analyzedAt:new Date().toISOString()}};
 const prior=option('--review-of'),priorAnalyzer=option('--previous-analyzer');
 if(prior||priorAnalyzer){assert(prior&&priorAnalyzer,'Review requires original summary and analyzer');const original=parse(prior);assert.equal(original.netlogSha256,report.netlogSha256,'Review must use unchanged raw NetLog');assert.equal(original.zipSha256,zipSha256);report.analysis.review={previousSummary:path.resolve(prior),previousSummarySha256:hash(fs.readFileSync(prior)),previousAnalyzer:path.resolve(priorAnalyzer),previousAnalyzerSha256:hash(fs.readFileSync(priorAnalyzer)),previousStatus:original.status,applicationRerun:false,decision:'Reclassified only the exact correlated IPv6 reachability socket pair and its local address, with no send events; all other endpoints/sends remain reviewable.',reference:REFERENCE};}
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({status:report.status,chromiumEvents:report.chromiumEvents,externalHttp:report.externalHttp.length,nodeExternal:report.nodeExternal.length,nonLoopbackSocketEvents:report.socketAssessment.length,unexplainedSendEvents:report.unexplainedSendEvents.length}));
 process.exitCode=report.status==='PASS_OBSERVED_SCOPE'?0:1;
}

'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),dc=require('node:diagnostics_channel');
exports.run=async function(vscode){
 const report={startedAt:new Date().toISOString(),scope:'Fresh profile startup, idle and Mango panel; Chromium netlog plus extension-host undici diagnostics. Local loopback controls only, no credentials or paid API requests.',events:[],checks:[]};
 const file=process.env.MANGO_NETWORK_REPORT;
 let phase='idle',server,panel;
 const onRequest=({request})=>{try{const url=new URL(request.path,request.origin);report.events.push({at:new Date().toISOString(),phase,transport:'undici',origin:url.origin,path:url.pathname});}catch{report.events.push({phase,transport:'undici',error:'unparseable address'});}};
 dc.channel('undici:request:create').subscribe(onRequest);
 try{
  await new Promise(r=>setTimeout(r,20000));
  phase='mango-panel';
  const mango=vscode.extensions.getExtension('mango.mango-assistant');if(!mango)throw Error('Bundled Mango missing');await mango.activate();
  report.extensionPath=mango.extensionPath;
  if(!mango.extensionPath.toLowerCase().startsWith(path.join(vscode.env.appRoot,'extensions').toLowerCase()))throw Error('Mango is not packaged');
  await vscode.commands.executeCommand('mango.open');
  await new Promise(r=>setTimeout(r,20000));
  phase='loopback-observability-control';
  server=http.createServer((req,res)=>{report.events.push({phase,transport:'local-server',path:req.url});res.setHeader('Access-Control-Allow-Origin','*');res.end('network-observer-control');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const response=await fetch(origin+'/node-control');if(await response.text()!=='network-observer-control')throw Error('Node control failed');
  panel=vscode.window.createWebviewPanel('mangoNetworkControl','Network observer control',vscode.ViewColumn.One,{enableScripts:true});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Chromium control timeout')),15000);panel.webview.onDidReceiveMessage(m=>{if(m.control==='PASS'){clearTimeout(timer);resolve();}});panel.webview.html=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-control'; connect-src ${origin}"><script nonce="control">const api=acquireVsCodeApi();fetch('${origin}/chromium-control').then(r=>r.text()).then(t=>{if(t==='network-observer-control')api.postMessage({control:'PASS'})});</script>`;});
  report.checks.push({name:'Node and Chromium loopback observation controls',status:'PASS'});
  report.status='PASS';
 }catch(e){report.status='FAIL';report.error=e.message;}
 finally{dc.channel('undici:request:create').unsubscribe(onRequest);panel?.dispose();if(server)await new Promise(r=>server.close(r));report.completedAt=new Date().toISOString();await fs.writeFile(file,JSON.stringify(report,null,2)+'\n');}
};

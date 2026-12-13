'use strict';
// Ordinary API compatibility checks; no vulnerability payloads or remote services.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http');
const {createRequire}=require('node:module'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),store=path.join(root,'vendor/code-oss/node_modules/.pnpm');
const checks=[];
async function installed(name,version){
 const prefix=name.replace('/','+')+'@'+version;
 const entry=(await fs.readdir(store)).find(file=>file===prefix||file.startsWith(prefix+'_')||file.startsWith(prefix+'('));
 assert(entry,'Missing locked dependency '+name+'@'+version);
 const folder=path.join(store,entry,'node_modules',name),metadata=JSON.parse(await fs.readFile(path.join(folder,'package.json'),'utf8'));
 assert.equal(metadata.version,version);return createRequire(path.join(folder,'package.json'));
}
async function main(){
 for(const version of ['6.0.8','7.1.1']){
  const req=await installed('cross-spawn',version),spawn=req('cross-spawn');
  const result=spawn.sync(process.execPath,['-e','process.stdout.write(JSON.stringify(process.argv.slice(1)))','alpha beta','Манго'],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),['alpha beta','Манго']);checks.push('cross-spawn '+version+' argument round trip');
 }
 const domRequire=await installed('dompurify','3.5.0'),jsdomRequire=await installed('jsdom','28.1.0');
 const window=new (jsdomRequire('jsdom').JSDOM)('').window;
 try{const markup='<h1>Mango</h1><p><em>Ready</em></p><a href="https://example.test/docs">Docs</a>';assert.equal(domRequire('dompurify')(window).sanitize(markup),markup);}finally{window.close();}
 checks.push('DOMPurify Markdown formatting and ordinary HTTPS link');
 const forgeRequire=await installed('node-forge','1.4.4'),forge=forgeRequire('node-forge'),digest=forge.md.sha256.create();digest.update('Mango');
 assert.equal(digest.digest().toHex(),crypto.createHash('sha256').update('Mango').digest('hex'));
 const value=forge.asn1.create(forge.asn1.Class.UNIVERSAL,forge.asn1.Type.UTF8,false,'Mango');assert.equal(forge.asn1.fromDer(forge.asn1.toDer(value)).value,'Mango');checks.push('node-forge digest and ASN.1 round trip');
 const bodyRequire=await installed('body-parser','2.4.0'),parse=bodyRequire('body-parser').json();
 const server=http.createServer((req,res)=>parse(req,res,error=>{res.writeHead(error?400:200,{'content-type':'application/json'});res.end(JSON.stringify(error?{error:'invalid JSON'}:req.body));}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const value={message:'Mango Манго',items:[1,2]},response=await fetch('http://127.0.0.1:'+server.address().port,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});assert.equal(response.status,200);assert.deepEqual(await response.json(),value);}finally{await new Promise(resolve=>server.close(resolve));}
 checks.push('body-parser ordinary JSON request');
 const sdk=await installed('@modelcontextprotocol/sdk','1.32.0');
 const {Client}=sdk('@modelcontextprotocol/sdk/client'),{Server}=sdk('@modelcontextprotocol/sdk/server'),{InMemoryTransport}=sdk('@modelcontextprotocol/sdk/inMemory.js'),{ListToolsRequestSchema}=sdk('@modelcontextprotocol/sdk/types.js');
 const client=new Client({name:'mango-compat-client',version:'1.0.0'}),service=new Server({name:'mango-compat-server',version:'1.0.0'},{capabilities:{tools:{}}}),[left,right]=InMemoryTransport.createLinkedPair();
 service.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[]}));
 try{await Promise.all([service.connect(left),client.connect(right)]);assert.deepEqual((await client.listTools()).tools,[]);}finally{await Promise.allSettled([client.close(),service.close()]);}
 checks.push('MCP SDK in-memory initialize/listTools contract');
 const viteRequire=await installed('vite','8.4.0'),vite=await import(pathToFileURL(viteRequire.resolve('vite')).href),temporary=await fs.mkdtemp(path.join(os.tmpdir(),'mango-vite-compat-'));
 try{const entry=path.join(temporary,'entry.js');await fs.writeFile(entry,'export const message="Mango";\n');const output=await vite.build({root:temporary,configFile:false,logLevel:'silent',build:{write:false,minify:false,lib:{entry,formats:['es']}}});const built=Array.isArray(output)?output[0]:output;const code=built.output.find(item=>item.type==='chunk').code;assert.equal((await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).message,'Mango');}finally{await fs.rm(temporary,{recursive:true,force:true});}
 checks.push('Vite JavaScript library build');
 await installed('electron','42.11.16');checks.push('Electron test-dependency manifest pin (not application startup)');
 const report={checkedAt:new Date().toISOString(),status:'PASS',checks,patches:require('./build-patches.cjs').patchManifest(),scope:'Ordinary dependency API checks; native packages, real provider accounts and production installation are separate.'};
 await fs.mkdir(path.join(root,'evidence'),{recursive:true});await fs.writeFile(path.join(root,'evidence/upstream-dependency-compat.json'),JSON.stringify(report,null,2)+'\n');
 console.log('PASS: '+checks.length+' upstream dependency compatibility checks.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});

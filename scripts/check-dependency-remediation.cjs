'use strict';
// Local compatibility and regression checks; no external API or credentials.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http'),cp=require('node:child_process'),Module=require('node:module'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const resolve=(name,base=source)=>require.resolve(name,{paths:[base,path.join(source,'node_modules/.pnpm')]});
const from=(name,base=source)=>require(resolve(name,base));
function info(name,base=source){let dir=path.dirname(resolve(name,base));for(;;){const file=path.join(dir,'package.json');if(fs.existsSync(file)){const value=JSON.parse(fs.readFileSync(file,'utf8'));if(value.name===name)return value;}const parent=path.dirname(dir);if(parent===dir)throw Error('Missing package metadata: '+name);dir=parent;}}
const checks=[];const pass=(name,extra={})=>checks.push({name,status:'PASS',...extra});
const expected={tar:'8.0.2',zod:'4.6.6',undici:'7.30.1','follow-redirects':'1.16.2',ws:'8.23.0'};
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
 for(const [name,version] of Object.entries(expected))assert.equal(info(name).version,version);
 const emmet=path.join(source,'extensions/emmet'),markdown=path.join(source,'extensions/markdown-language-features');
 assert.equal(info('image-size',emmet).version,'2.0.3');
 assert.equal(info('markdown-it',markdown).version,'14.3.3');
 const sandbox=fs.realpathSync(path.join(source,'node_modules/@vscode/sandbox-runtime'));assert.equal(info('zod',sandbox).version,'4.6.6');
 pass('Pinned installed runtime versions');

 const temp=await fsp.mkdtemp(path.join(root,'.runtime/dependency-check-'));
 const tar=from('tar');await fsp.mkdir(path.join(temp,'in'));await fsp.mkdir(path.join(temp,'out'));
 await fsp.writeFile(path.join(temp,'in/example.txt'),'Mango dependency compatibility\n');
 await tar.c({file:path.join(temp,'valid.tar.gz'),cwd:path.join(temp,'in'),gzip:true},['example.txt']);
 await tar.x({file:path.join(temp,'valid.tar.gz'),cwd:path.join(temp,'out')});
 assert.equal(await fsp.readFile(path.join(temp,'out/example.txt'),'utf8'),'Mango dependency compatibility\n');
 const block=Buffer.alloc(512);new tar.Header({path:'../escape.txt',size:1,type:'File',mode:0o600}).encode(block);
 await fsp.writeFile(path.join(temp,'bad.tar'),Buffer.concat([block,Buffer.from('x'),Buffer.alloc(511+1024)]));
 let refused=false;try{await tar.x({file:path.join(temp,'bad.tar'),cwd:path.join(temp,'out'),strict:true});}catch{refused=true;}
 assert(!fs.existsSync(path.join(temp,'escape.txt')));assert(!fs.existsSync(path.join(temp,'out/escape.txt')));pass('tar v8 archive round-trip and traversal refusal',{strictRejected:refused});

 const schemaSource=await fsp.readFile(path.join(sandbox,'dist/sandbox/sandbox-config.js'),'utf8');
 const makeSchema=new Function('z',schemaSource.replace("import { z } from 'zod';",'').replaceAll('export const ','const ')+'\nreturn SandboxRuntimeConfigSchema;');
 const previous=makeSchema(require(path.join(source,'node_modules/.pnpm/zod@3.25.76/node_modules/zod')).z),current=makeSchema(from('zod',sandbox).z);
 const valid={network:{allowedDomains:['github.com','*.npmjs.org'],deniedDomains:[]},filesystem:{denyRead:['/private'],allowWrite:['/work'],denyWrite:['/work/.git']}};
 const samples=[{},valid,{...valid,ignoreViolations:{'*':['/tmp']},ripgrep:{command:'rg',args:['--hidden']}},{...valid,network:{allowedDomains:['*'],deniedDomains:[]}},{...valid,network:{allowedDomains:['*.com'],deniedDomains:[]}},{...valid,filesystem:{...valid.filesystem,allowWrite:['']}},{...valid,mandatoryDenySearchDepth:11},{...valid,network:{...valid.network,httpProxyPort:70000}}];
 for(const sample of samples){const old=previous.safeParse(sample),now=current.safeParse(sample);assert.equal(now.success,old.success);if(old.success)assert.deepEqual(now.data,old.data);}
 pass('Sandbox schema valid/invalid policy decisions preserved across zod upgrade',{cases:samples.length});

 const esbuild=from('esbuild',path.join(source,'build'));
 const bundled=esbuild.buildSync({entryPoints:[path.join(emmet,'src/imageSizeHelper.ts')],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent'});
 const mod=new Module(path.join(temp,'emmet.cjs'),module);mod.filename=path.join(temp,'emmet.cjs');mod.paths=Module._nodeModulePaths(emmet);mod._compile(bundled.outputFiles[0].text,mod.filename);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=','base64');
 const pngFile=path.join(temp,'sample.png');await fsp.writeFile(pngFile,png);assert.equal((await mod.exports.getImageSize(pngFile)).width,1);assert.equal((await mod.exports.getImageSize('data:image/png;base64,'+png.toString('base64'))).height,1);
 const imageModule=require.resolve('image-size',{paths:[emmet]});
 const malformed=cp.spawnSync(process.execPath,['-e',`const {imageSize}=require(${JSON.stringify(imageModule)});const b=Buffer.alloc(16);b.write('icns');b.writeUInt32BE(16,4);b.write('ic07',8);try{imageSize(b);process.exit(2)}catch{process.exit(0)}`],{timeout:2000,windowsHide:true});
 assert.equal(malformed.status,0);pass('Emmet image-size v2 file/data URL and malformed ICNS rejection');

 const md=from('markdown-it',markdown)();assert.match(md.render('**Mango**'),/<strong>Mango<\/strong>/);assert(!md.render('[x](javascript:alert(1))').includes('href="javascript:'));pass('Markdown rendering and unsafe-link filtering');

 const {JSDOM}=from('jsdom');const dom=new JSDOM('');const purify=from('dompurify',markdown)(dom.window);
 assert.equal(info('dompurify',markdown).version,'3.4.17');const clean=purify.sanitize('<img src=x onerror=alert(1)><script>alert(2)</script><b>Mango</b>');assert(!/onerror|<script/i.test(clean));assert(clean.includes('<b>Mango</b>'));dom.window.close();
 const katex=from('katex');assert.equal(info('katex').version,'0.18.2');assert.match(katex.renderToString('x^2'),/katex/);assert(!katex.renderToString('\\href{https://example.com}{x}',Object.create({trust:true})).includes('<a '));
 pass('Updated DOMPurify and KaTeX preserve rendering and reject unsafe/inherited trust');
 const ip=from('ip-address');assert.equal(info('ip-address').version,'10.7.4');assert(ip.Address4.isValid('127.0.0.1'));assert(!ip.Address4.isValid('999.0.0.1'));assert(ip.Address6.isValid('::1'));assert(!ip.Address6.isValid(':::1'));
 for(const ext of ['css','html','json']){const clientBase=fs.realpathSync(path.join(source,'extensions/'+ext+'-language-features/node_modules/vscode-languageclient'));const glob=from('minimatch',clientBase);assert.equal(info('minimatch',clientBase).version,'11.0.12');const matcher=new glob.Minimatch('**/*.{css,html,json}',{noext:true});assert(matcher.match('src/example.'+ext));assert(!matcher.match('src/example.ts'));assert(new glob.Minimatch(glob.escape('file[1].'+ext)).match('file[1].'+ext));}
 pass('Proxy IP validation and CSS/HTML/JSON glob matching remain compatible');
 const Anthropic=from('@anthropic-ai/sdk');assert.equal(info('@anthropic-ai/sdk').version,'0.91.1');let syntheticRequests=0;
 const client=new Anthropic({apiKey:'synthetic-local-only',fetch:async(url,options)=>{syntheticRequests++;assert(String(url).endsWith('/v1/messages'));const input=JSON.parse(options.body);assert.equal(input.max_tokens,16);return new Response(JSON.stringify({id:'msg_local',type:'message',role:'assistant',model:'synthetic-model',content:[{type:'text',text:'local SDK compatibility'}],stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}}),{headers:{'content-type':'application/json'}});}});
 const localMessage=await client.messages.create({model:'synthetic-model',max_tokens:16,messages:[{role:'user',content:'local'}]});assert.equal(localMessage.content[0].text,'local SDK compatibility');assert.equal(syntheticRequests,1);pass('Anthropic SDK API compatibility using synthetic transport only');

 const server=http.createServer((req,res)=>{if(req.url==='/redirect'){res.writeHead(302,{location:'/ok'});res.end();}else if(req.url==='/loop'){res.writeHead(302,{location:'/loop'});res.end();}else res.end('Mango local transport');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
 try{const response=await from('undici').fetch(url+'/ok');assert.equal(await response.text(),'Mango local transport');const redirects=from('follow-redirects').http;const body=await new Promise((resolve,reject)=>redirects.get(url+'/redirect',res=>{let s='';res.on('data',b=>s+=b);res.on('end',()=>resolve(s));}).on('error',reject));assert.equal(body,'Mango local transport');await assert.rejects(new Promise((resolve,reject)=>redirects.get(url+'/loop',{maxRedirects:2},resolve).on('error',reject)),/redirects/i);pass('undici fetch and bounded follow-redirects transport');}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}

 const ws8=from('ws'),chrome=path.dirname(require.resolve('chrome-remote-interface/package.json',{paths:[source]})),ws7=from('ws',chrome);assert.equal(info('ws',chrome).version,'7.5.14');
 for(const client of [ws8,ws7]){const wss=new ws8.WebSocketServer({host:'127.0.0.1',port:0});await new Promise(resolve=>wss.once('listening',resolve));wss.on('connection',s=>s.on('message',b=>s.send(b)));const socket=new client('ws://127.0.0.1:'+wss.address().port);await new Promise((resolve,reject)=>{socket.on('error',reject);socket.on('open',()=>socket.send('Mango echo'));socket.on('message',b=>{try{assert.equal(b.toString(),'Mango echo');socket.close();resolve();}catch(e){reject(e);}});});await new Promise(resolve=>wss.close(resolve));}
 pass('ws v7/v8 local client-server compatibility');

 const manifest=read(path.join(root,'patches/code-oss-mango-build.json')),testSource=path.join(temp,'patch-source');await fsp.mkdir(testSource);
 for(const file of manifest.files){const dest=path.join(testSource,file.path);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.copyFile(path.join(source,file.path),dest);}
 for(const overlay of manifest.overlays){await fsp.mkdir(path.dirname(path.join(testSource,overlay.path)),{recursive:true});await fsp.writeFile(path.join(testSource,overlay.path),'invalid dependency lock');}
 const first=manifest.files[0],firstPath=path.join(testSource,first.path);let original=await fsp.readFile(firstPath,'utf8');for(const r of [...first.replacements].reverse())original=original.replace(r.after,r.before);await fsp.writeFile(firstPath,original);
 const patcher=require('./build-patches.cjs');assert.throws(()=>patcher.applyPatches(testSource),/Unexpected dependency overlay source/);assert.equal(hash(await fsp.readFile(firstPath)),hash(original));
 for(const overlay of manifest.overlays)await fsp.copyFile(path.join(root,'patches',overlay.overlay),path.join(testSource,overlay.path));
 patcher.applyPatches(testSource);patcher.applyPatches(testSource);pass('Dependency overlay tamper refusal is atomic and valid replay is idempotent');

 const output={checkedAt:new Date().toISOString(),status:'PASS',checks,patches:patcher.patchManifest(),limitations:['Compatibility checks target retained runtime APIs; final packaged inventory and native application tests are separate','Production workspace audit includes excluded Copilot/Microsoft extensions and test workspaces']};
 await fsp.writeFile(path.join(root,'evidence/dependency-remediation-checks-20261202.json'),JSON.stringify(output,null,2)+'\n');console.log(JSON.stringify({status:output.status,checks:checks.length}));
})().catch(e=>{console.error(e.stack);process.exitCode=1});

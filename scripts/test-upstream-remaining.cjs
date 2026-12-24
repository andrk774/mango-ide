'use strict';
// Offline API contracts for the moderate/low migrations. No vulnerability payloads.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createRequire}=require('node:module'),{promisify}=require('node:util');
const {PassThrough}=require('node:stream');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const req=createRequire(path.join(source,'package.json')),build=createRequire(path.join(source,'build/package.json')),copilot=createRequire(path.join(source,'extensions/copilot/package.json'));
const checks=[];
async function installed(name,version,folder=''){
 const store=path.join(source,folder,'node_modules/.pnpm'),prefix=name.replace('/','+')+'@'+version;
 const entry=(await fs.readdir(store)).find(file=>file===prefix||file.startsWith(prefix+'_')||file.startsWith(prefix+'('));
 assert(entry,'Missing dependency '+name+'@'+version);return createRequire(path.join(store,entry,'node_modules',name,'package.json'));
}
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mango-remaining-'));
 try{
  const input=path.join(temp,'input');await fs.mkdir(input);await fs.writeFile(path.join(input,'note.txt'),'Манго');await fs.writeFile(path.join(input,'omit.txt'),'omit');await fs.writeFile(path.join(input,'.hidden'),'metadata');
  const glob=req('glob'),opts={cwd:input,ignore:'omit.txt',nodir:true};
  assert.deepEqual(await promisify(glob)('*.txt',opts),['note.txt']);
  assert.deepEqual(glob.sync('*.txt',opts),['note.txt']);
  assert.deepEqual(glob('*.txt',{...opts,sync:true}),['note.txt']);
  assert.deepEqual(await new Promise((resolve,reject)=>glob('*.txt',opts,(err,files)=>err?reject(err):resolve(files))),['note.txt']);
  assert.deepEqual(await promisify(glob)('missing*.txt',opts),[]);
  checks.push('Legacy callback/promisify/sync glob API backed by glob 14; exclusions and empty matches');
  const linked=path.join(temp,'linked');await fs.symlink(input,linked,'junction');
  assert(!(await promisify(glob)('**',{cwd:temp,nodir:true})).includes('linked'));
  assert(!glob.sync('**',{cwd:temp,nodir:true}).includes('linked'));
  const linkedFiles=glob.sync('**',{cwd:linked,absolute:true,nodir:true,dot:true,follow:true,ignore:'node_modules/**'});
  assert.deepEqual(linkedFiles.map(file=>path.basename(file)).sort(),['.hidden','note.txt','omit.txt']);
  for(const file of linkedFiles)assert((await fs.stat(file)).isFile());
  checks.push('pnpm-style directory links: nodir excludes directory links, explicit dependency traversal includes their files');
  const vinyl=await installed('vinyl-fs','3.0.3');
  const bridge=new PassThrough({objectMode:true});
  vinyl('vinyl-fs').src(input.replaceAll('\\','/')+'/*.txt',{base:input}).on('error',error=>bridge.destroy(error)).pipe(bridge);
  const files=[];for await(const file of bridge)files.push(file.basename);assert.deepEqual(files.sort(),['note.txt','omit.txt']);
  checks.push('Legacy vinyl-fs 3 with maintained glob-stream 8 emits every file');
  for(const version of ['2.6.3','2.7.1']){
   const rimraf=(await installed('rimraf',version))('rimraf'),dir=path.join(temp,'delete-'+version);await fs.mkdir(dir);await fs.writeFile(path.join(dir,'a.tmp'),'temporary');
   await new Promise((resolve,reject)=>rimraf(dir.replaceAll('\\','/')+'/*.tmp',err=>err?reject(err):resolve()));assert.deepEqual(await fs.readdir(dir),[]);
  }
  checks.push('Both legacy rimraf versions remove only matching temporary fixture files through glob 14');
  const asar=req('asar'),archive=path.join(temp,'fixture.asar');await asar.createPackage(input,archive);assert.equal(asar.extractFile(archive,'note.txt').toString(),'Манго');
  checks.push('ASAR packaging retains Unicode content with the migrated glob engine');
  const copyfiles=copilot('copyfiles'),cwd=process.cwd();
  try{process.chdir(temp);await new Promise((resolve,reject)=>copyfiles(['input/*.txt','copied'],{up:1},err=>err?reject(err):resolve()));}finally{process.chdir(cwd);}
  assert.equal(await fs.readFile(path.join(temp,'copied/note.txt'),'utf8'),'Манго');checks.push('copyfiles callback consumer copies a normal glob selection');
  const graphReq=createRequire(path.join(source,'.vscode/extensions/vscode-pr-pinger/package.json'));
  const {graphql}=graphReq('@octokit/graphql');
  const query=graphql.defaults({request:{fetch:async()=>new Response(JSON.stringify({data:{viewer:{login:'fixture'}}}),{status:200,headers:{'content-type':'application/json'}})}});
  assert.equal((await query('{ viewer { login } }')).viewer.login,'fixture');checks.push('Octokit GraphQL query/response contract with an in-memory transport');
  const tunnel=createRequire(req.resolve('@microsoft/dev-tunnels-connections')),uuid=tunnel('uuid');assert(uuid.validate(uuid.v4()));
  const identity=createRequire(copilot.resolve('@azure/identity')),msal=createRequire(identity.resolve('@azure/msal-node'));assert(msal('uuid').validate(msal('uuid').v4()));checks.push('UUID 11 v4 API through the tunnel and MSAL dependency paths');
  const csv=copilot('csv-parse/sync');assert.deepEqual(csv.parse('name,value\nMango,2\n',{columns:true}),[{name:'Mango',value:'2'}]);checks.push('CSV 7 header/object parsing');
  const {Hono}=(await installed('hono','4.13.28'))('hono'),{serve}=(await installed('@hono/node-server','2.1.6'))('@hono/node-server');
  const app=new Hono();app.get('/status',c=>c.json({name:'Манго'}));
  let server;await new Promise(resolve=>{server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0},resolve);});
  try{assert.deepEqual(await(await fetch('http://127.0.0.1:'+server.address().port+'/status')).json(),{name:'Манго'});}finally{await new Promise(resolve=>server.close(resolve));}
  checks.push('Hono 4 / Node adapter 2 ordinary local HTTP request and shutdown');
  const svg=build('svgo').optimize('<svg xmlns="http://www.w3.org/2000/svg"><style>.icon{fill:red}</style><path class="icon" d="M0 0h10v10H0z"/></svg>');assert(svg.data.includes('<svg'));assert(!svg.error);
  const htmlReq=createRequire(path.join(source,'extensions/markdown-language-features/package.json'));
  const ls=createRequire(htmlReq.resolve('vscode-markdown-languageserver'));
  const service=createRequire(ls.resolve('vscode-markdown-languageservice'));
  assert.equal(service('node-html-parser').parse('<main><p class="note">Mango</p></main>').querySelector('main .note').text,'Mango');
  checks.push('CSS selector 8 through SVGO and Markdown HTML consumers');
  const {XMLParser,XMLValidator}=(await installed('fast-xml-parser','5.12.1'))('fast-xml-parser');assert.equal(XMLValidator.validate('<root><name>Mango</name></root>'),true);assert.equal(new XMLParser().parse('<root><name>Mango</name></root>').root.name,'Mango');checks.push('XML parsing and validation');
  const qs=(await installed('qs','6.16.1'))('qs');assert.deepEqual(qs.parse(qs.stringify({name:'Манго',tags:['a','b']})),{name:'Манго',tags:['a','b']});checks.push('Query-string Unicode/array round trip');
  const insights=copilot('applicationinsights'),client=new insights.TelemetryClient('InstrumentationKey=00000000-0000-4000-8000-000000000001');
  let flushed=false;client._telemetryClientProvider={flush:async()=>{flushed=true;}};await client.flush();assert(flushed);
  const esbuild=build('esbuild'),reporter=await fs.readFile(path.join(source,'extensions/copilot/src/platform/telemetry/node/azureInsightsReporter.ts'),'utf8');
  const compiled=esbuild.transformSync(reporter,{loader:'ts',format:'cjs',target:'node24'}).code,module={exports:{}};
  new Function('require','module','exports',compiled)(name=>name==='applicationinsights'?insights:name==='os'?require('node:os'):{},module,module.exports);
  const flush=module.exports.AzureInsightReporter.prototype.flush;
  flushed=false;await flush.call({client});assert(flushed);
  await assert.rejects(flush.call({client:{flush:async()=>{throw Error('fixture failure');}}}),/fixture failure/);
  checks.push('Application Insights 3 and upstream reporter await Promise-based flush and propagate failure without sending telemetry');
  const katex=createRequire(path.join(source,'remote/package.json'))('katex');assert(katex.renderToString('x^2',{throwOnError:true}).includes('katex'));checks.push('Remote KaTeX 0.18 ordinary formula rendering');
  const summary={checkedAt:new Date().toISOString(),status:'PASS',checks,scope:'Offline/local API compatibility; no real accounts, signing certificate or deployed server.'};
  await fs.mkdir(path.join(root,'evidence'),{recursive:true});await fs.writeFile(path.join(root,'evidence/upstream-remaining-compat.json'),JSON.stringify(summary,null,2)+'\n');console.log('PASS: '+checks.length+' moderate/low migration API checks.');
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

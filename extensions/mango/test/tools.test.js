'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {connect,result,selectTable,queryText}=require('../database');
const {grid}=require('../data-view');
const ops=require('../operations'),catalog=require('../catalog');
const {endpoint,completionText}=require('../inline');
const {kotlinMain,processSpec}=require('../developer');
async function directory(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mango-tools-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;
}

test('SQLite reader isolates queries, quotes names, preserves integers and handles invalid SQL',async t=>{
  const {DatabaseSync}=require('node:sqlite');
  const file=path.join(await directory(t),'sample db.sqlite');
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE "some""table" (id INTEGER, title TEXT); INSERT INTO "some""table" VALUES (9223372036854775807,NULL)');
  db.close();
  const reader=await connect({kind:'sqlite',filename:file});
  const [table]=await reader.tables();
  assert.equal(table.name,'some"table');assert.equal(table.columns[1].name,'title');
  assert.deepEqual((await reader.query(selectTable(table,'sqlite'))).rows,[['9223372036854775807',null]]);
  await assert.rejects(reader.query('DELETE FROM x'));
  await assert.rejects(reader.query('SELECT * FROM absent'));
  assert.deepEqual((await reader.query('WITH x(v) AS (SELECT 7) SELECT v FROM x;')).rows,[['7']]);
  await reader.close();
  await assert.rejects(reader.tables(),/закрыто/);
});
test('SQL guard, data boundaries and webview escaping',()=>{
  for(const text of ['SELECT 1; DELETE FROM users','PRAGMA writable_schema=1','DROP TABLE x','SELECT \0','UPDATE a SET n=1'])assert.throws(()=>queryText(text));
  assert.match(selectTable({schema:'alpha',name:'a`b'},'mysql'),/`alpha`\.`a``b`/);
  const data=result(['</th>','large','nullable'],Array(520).fill(['<script>',Buffer.alloc(6),null]));
  assert.equal(data.rows.length,500);assert(data.truncated);assert.equal(data.rows[0][1],'[6 байт]');
  assert.match(grid(data),/&lt;script&gt;/);assert(!grid(data).includes('<script>'));
  assert.equal(result(['long'],[['a'.repeat(5000)]]).rows[0][0].length,2049);
});
test('Kotlin adapter resolves the suggested main class for a source file',()=>{
  assert.equal(processSpec('lib/hello.kt').type,'kotlin');
  assert.equal(kotlinMain('lib/hello.kt','package mango.demo\nfun main(){}'),'mango.demo.HelloKt');
  assert.equal(kotlinMain('hello.kt','@file:JvmName("Entry")\npackage sample'),'sample.Entry');
});
test('Kubernetes binds all reads to the selected context and shows scaled-to-zero separately',async()=>{
  const calls=[];
  const list=await ops.cluster('demo','mango',async(bin,args)=>{
    assert.equal(bin,'kubectl');assert.deepEqual(args.slice(0,4),['--context','demo','--namespace','mango']);
    const kind=args[args.indexOf('get')+1];calls.push(kind);
    return JSON.stringify({items:[{metadata:{name:'a'},spec:{replicas:0,containers:[{}],type:'ClusterIP',ports:[{port:443,protocol:'TCP'}]},status:{containerStatuses:[{ready:true,restartCount:3}]}}]});
  });
  assert.deepEqual(calls,['deployments','pods','services']);
  assert.match(list[0].detail,/Остановлено/);assert.match(list[1].detail,/Перезапуски 3/);assert.match(list[2].detail,/443\/TCP/);
  await assert.rejects(ops.cluster('demo','-all',()=>assert.fail()));
});
test('Docker actions use container IDs from the selected context, SSH accepts a single target',async()=>{
  const id='a'.repeat(64);
  const data=await ops.docker('desktop',async(bin,args)=>{
    assert.equal(bin,'docker');assert.equal(args[1],'desktop');
    return args.includes('ps')?JSON.stringify({ID:id}):JSON.stringify({Tag:'latest'});
  });
  assert.equal(data.images[0].Tag,'latest');
  assert.deepEqual(ops.containerCommand('desktop','logs',data.containers[0]),['--context','desktop','logs','--tail','160',id]);
  assert.throws(()=>ops.containerCommand('desktop','rm',{ID:id}));
  assert.throws(()=>ops.containerCommand('desktop','restart',{ID:'abc'}));
  assert(ops.validHost('tester@dev-1.example'));assert(!ops.validHost('-V'));assert(!ops.validHost('host --param'));
});
test('catalog pins every download, checks the digest and rejects unexpected redirects',async t=>{
  const entries=require('../tool-catalog'),folder=await directory(t);
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length);
  for(const entry of entries)for(const os of Object.keys(entry.builds)){
    const spec=catalog.packageFor(entry,os);
    assert.match(spec.url,/^https:\/\/open-vsx.org\/api\/.+\.vsix$/);
    assert.match(spec.sha256,/^[a-f0-9]{64}$/);
  }
  const spec={url:'https://open-vsx.org/fixture',sha256:crypto.createHash('sha256').update('example').digest('hex')};
  const signal=AbortSignal.timeout(10000),file=path.join(folder,'a.vsix');
  await catalog.download(spec,file,signal,async()=>new Response('example'));
  assert.equal(await fs.readFile(file,'utf8'),'example');
  await assert.rejects(catalog.download(spec,file+'.bad',signal,async()=>new Response('changed')),/сумма/);
  await assert.rejects(catalog.download(spec,file+'.redirect',signal,async()=>Response.redirect('https://example.org/file')),/адрес/);
});
test('inline completion is opt-in, uses local streaming without a key and drops stale results',async t=>{
  const root=await directory(t),core=require('../../../packages/core/index.cjs');
  const text='const count = ',file=path.join(root,'count.js');
  await fs.writeFile(file,text);
  assert.equal(endpoint('https://example.org'),undefined);assert(!endpoint('http://localhost:123/?token=1'));
  assert.equal(completionText('```js\n42;\n```',''),'42;');assert.equal(completionText('abc','abcdef'),'');
  const requests=[];
  const server=require('node:http').createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    requests.push({auth:req.headers.authorization,body:JSON.parse(body)});
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: {"choices":[{"index":0,"delta":{"content":"42;"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const values=['http://127.0.0.1:'+server.address().port+'/v1','test-model'];
  const commands={},noop=()=>({dispose(){}});let provider;
  const v={workspace:{isTrusted:true,getConfiguration:()=>({get:()=>undefined}),onDidChangeWorkspaceFolders:noop},
    window:{registerTerminalProfileProvider:noop,showInputBox:async()=>values.shift(),showInformationMessage:async()=>'Включить',showErrorMessage:assert.fail,onDidChangeActiveTextEditor:noop},
    commands:{registerCommand:(name,fn)=>{commands[name]=fn;return noop();}},
    languages:{registerCompletionItemProvider:noop,registerInlineCompletionItemProvider:(_,p)=>{provider=p;return noop();}},
    Range:class {},InlineCompletionItem:class {constructor(text){this.text=text;}}};
  require('../tools').register(v,{subscriptions:[]},{key:'private-value',root:()=>root,clean:x=>x,core:()=>core,workbench:{workspace:()=>new core.Workspace(root)}});
  const doc={version:1,languageId:'javascript',uri:{scheme:'file',fsPath:file},getText:()=>text,offsetAt:()=>text.length};
  const provide=()=>provider.provideInlineCompletionItems(doc,{},{},{onCancellationRequested:noop});
  const toggle=commands['mango.tools.autocomplete'];
  assert.equal(await provide(),undefined);
  await toggle();assert.equal((await provide())[0].text,'42;');
  assert.equal(requests.length,1);assert.equal(requests[0].auth,undefined);assert(!JSON.stringify(requests).includes('private-value'));
  const pending=provide();doc.version++;assert.equal(await pending,undefined);
  doc.uri.fsPath=path.join(root,'.env');
  assert.equal(await provide(),undefined);assert.equal(requests.length,1);
  await toggle();assert.equal(await provide(),undefined);
});

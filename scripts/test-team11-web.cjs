'use strict';
// Real extension webview and message dispatch, isolated transport. Never sends a request to a provider.
const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const extensionUri=path.resolve(__dirname,'../extensions/mango');
const team=require('../extensions/mango/team11');
async function test(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
   const page=await browser.newPage({viewport:{width:820,height:820}});
   const errors=[],memory=new Map(),stats=new Map();let listener,open,calls=0,confirm=false;
   const store=m=>({get:(k,d)=>m.get(k)??d,update:(k,v)=>m.set(k,v)});
   page.setDefaultTimeout(6000);
   page.on('pageerror',err=>errors.push(err.message));
   const webview={cspSource:"'self'",asWebviewUri:file=>'https://mango.test/'+path.basename(file),
       onDidReceiveMessage:fn=>{listener=fn},postMessage:m=>page.evaluate(m=>window.postMessage(m,'*'),m)};
   const v={Uri:{joinPath:path.join},ViewColumn:{Beside:1},extensions:{getExtension:()=>null},
    commands:{registerCommand:(_,fn)=>{open=fn}},
    window:{createWebviewPanel:()=>({webview,onDidDispose:()=>{}}),showInputBox:async()=>'fake-test-only',showWarningMessage:async()=>confirm?'Разрешить':undefined},
    workspace:{getConfiguration:()=>({get:()=>false}),onDidChangeWorkspaceFolders:()=>{}}};
   const previous=global.fetch;
   global.fetch=async(url,opt)=>{
    if(!url.startsWith('https://api.moonshot.ai/'))throw Error('offline');
    assert.equal(opt.headers.Authorization,'Bearer fake-test-only');
    calls++;return new Response(JSON.stringify({choices:[{message:{content:'Kimi mock reply'}}],usage:{total_tokens:7}}));
   };
   team.register(v,{subscriptions:[],workspaceState:store(memory),globalState:store(stats),extensionUri},{root:()=>'/tmp/mock',clean:x=>x});
   await open();
   await page.exposeFunction('toExtension',msg=>listener(msg));
   await page.addInitScript(()=>{window.acquireVsCodeApi=()=>({postMessage:m=>window.toExtension(m)});});
   await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!=='https://mango.test')return r.abort();
    if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:webview.html});
    if(!['/team11.js','/team11.css'].includes(u.pathname))return r.fulfill({status:404});
    return r.fulfill({contentType:u.pathname.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(path.join(extensionUri,'media',u.pathname.slice(1)))});
   });
   await page.goto('https://mango.test/');
   await page.click('[data-section=models]');
   await page.click('[data-provider=kimi] summary');
   await page.click('[data-set=kimi]');
   await page.click('[data-test=kimi]');
   await page.waitForTimeout(100);
   assert.equal(calls,0);
   await page.click('[data-choose=kimi]');
   await page.fill('#m11-task','Задание');
   await page.click('#m11-start');await page.waitForTimeout(120);
   assert.equal(calls,0);confirm=true;
   await page.click('#m11-start');await page.waitForSelector('#m11-out pre');
   assert.equal(calls,1);
   assert.equal(await page.textContent('#m11-out pre'),'Kimi mock reply');
   assert.equal(stats.get('team11.usage').tokens,7);
   assert.ok(!JSON.stringify([...memory]).includes('fake-test-only'));
   await page.waitForSelector('[data-op="3"]');
   await page.click('[data-section=models]');
   await page.waitForFunction(()=>document.querySelector('[data-provider=kimi] summary').textContent.includes('Есть ответ'));
   await page.click('[data-test=kimi]');
   await page.waitForFunction(()=>document.querySelector('#m11-checkstatus').textContent.includes('ответили в этой панели 1'));
   assert.equal(calls,2);
   assert.deepEqual(errors,[]);global.fetch=previous;
   console.log('PASS IDE command, CSP, consent refusal, mock Kimi response, usage, handoff');
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});

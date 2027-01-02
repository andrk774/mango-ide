'use strict';
// Render the extension's actual webview with its nonce and CSP. Substitute VS Code
// and the model transport so no real project or provider account is used.
const {chromium}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path');
const os=require('node:os'),assert=require('node:assert/strict'),Module=require('node:module');
const root=path.resolve(__dirname,'..'),extensionUri=path.join(root,'extensions/mango');
const vscode={Uri:{joinPath:path.join},window:{},workspace:{}};
const old=Module._load;
Module._load=function(name,...args){return name==='vscode'?vscode:old.call(this,name,...args);};
const {Assistant}=require('../extensions/mango/extension');
Module._load=old;

const theme=dark=>':root{--vscode-font-family:"DejaVu Sans",sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:monospace;'+
 (dark?'--vscode-foreground:#f1f1fa;--vscode-sideBar-background:#191a23;--vscode-textBlockQuote-background:#262733;--vscode-input-background:#22232d;--vscode-panel-border:#383947;--vscode-descriptionForeground:#b4b5c5;':
 '--vscode-foreground:#242538;--vscode-sideBar-background:#fcfcff;--vscode-textBlockQuote-background:#f0f1f6;--vscode-input-background:#fff;--vscode-panel-border:#dbdcea;--vscode-descriptionForeground:#545468;')+
 '--vscode-focusBorder:#9175f5;--vscode-list-hoverBackground:#835fee19;}';
async function main(){
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'mango-panel-'));
 const secret=require('node:crypto').randomUUID();
 const original=globalThis.fetch;
 let browser;
 try{
  const project=path.join(work,'example');
  await fs.mkdir(project);
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  for(const width of [224,256,320,390]){
   const dark=[256,390].includes(width),page=await browser.newPage({viewport:{width,height:width<300?650:840}}),errors=[];
   page.setDefaultTimeout(6500);
   page.on('pageerror',e=>errors.push(e.message));
   let stored,count=0,listener;
   const steps=[];
   const noSecrets=data=>assert(!JSON.stringify(data).includes(secret));
   vscode.commands={executeCommand:async command=>{assert.equal(command,'mango.open');}};
   vscode.window={
    async showInputBox(o){assert.equal(o.password,true);steps.push('key');return secret;},
    async showQuickPick(items){steps.push('model');return items[steps.length===2?0:1];}
   };
   vscode.workspace={workspaceFolders:[{uri:{scheme:'file',fsPath:project}}],isTrusted:true,textDocuments:[],
    getConfiguration:()=>({get:(key,fallback)=>key==='budget'?1:fallback})};
   const controller=new Assistant({globalStorageUri:{fsPath:path.join(work,String(width))},extensionUri,subscriptions:[],
    globalState:{get:()=>stored,update:async(k,v)=>{noSecrets(v);stored=v;}}});
   controller.vault={supported:false};
   await controller.restorePromise;
   globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://api.keyoneday.ru/v1/messages');
    assert.equal(options.headers['x-api-key'],secret);
    assert.equal(JSON.parse(options.body).model,'claude-opus-5');
    count++;
    const text='Проверяйте длину массива перед делением. Для пустого массива вернём 0.\n```js\nfunction mean(values) {\n  if (!values.length) return 0;\n  const total = values.reduce(\n    (a, b) => a + b, 0\n  );\n  return total / values.length;\n}\n```';
    return Response.json({stop_reason:'end_turn',content:[{type:'text',text}],usage:{input_tokens:85,output_tokens:74}});
   };
   const webview={cspSource:"'self'",asWebviewUri:file=>'https://mango.test/'+path.basename(file),
    onDidReceiveMessage:fn=>{listener=fn;return {dispose(){}};},postMessage:()=>{}};
   controller.resolveWebviewView({webview});
   webview.postMessage=m=>{noSecrets(m);return page.evaluate(message=>window.postMessage(message,'*'),m).catch(e=>errors.push(e.message));};
   await page.exposeFunction('toExtension',m=>listener(m));
   await page.addInitScript(()=>{let state;window.acquireVsCodeApi=()=>({getState:()=>state,setState:s=>state=s,postMessage:m=>window.toExtension(m)});});
   await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!=='https://mango.test')return route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:webview.html});
    if(!['/panel.js','/panel.css','/dropdowns.css'].includes(u.pathname))return route.fulfill({status:404});
    const css=u.pathname.endsWith('css');
    return route.fulfill({contentType:css?'text/css':'text/javascript',body:(await fs.readFile(path.join(extensionUri,'media',u.pathname.slice(1)),'utf8'))+(css?theme(dark):'')});
   });
   await page.goto('https://mango.test/');
   await page.evaluate(d=>document.body.className=d?'vscode-dark':'vscode-light',dark);
   async function check(phase){
    const layout=await page.evaluate(()=>[document.documentElement,document.body,document.getElementById('thread')].every(el=>el.clientWidth>=el.scrollWidth));
    assert(layout,phase+' overflow '+width);
    assert(await page.locator('#prompt').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    noSecrets(await page.content());
    if(width>=320)await page.screenshot({path:path.join(root,'.runtime','mango-'+phase+'-'+width+'.png')});
   }
   await page.waitForFunction(()=>document.getElementById('state').textContent!=='Загрузка помощника…');
   await check('setup');
   await page.fill('#prompt','Проверь функцию mean. Что произойдёт с пустым массивом?');
   await page.click('#keyoneday');
   await page.waitForSelector('#idea-fix');
   assert.equal(count,0);assert.deepEqual(steps,['key','model']);
   assert.match(await page.inputValue('#prompt'),/mean/);
   await check('ready');
   await page.press('#prompt','Shift+Enter');
   assert.equal(count,0);assert.match(await page.inputValue('#prompt'),/\n$/);
   await page.press('#prompt','Enter');
   await page.getByText(/159 токенов/).waitFor();
   assert.equal(await page.inputValue('#prompt'),'');
   assert.equal(await page.locator('#messages pre').count(),1);
   assert.equal(count,1);await check('chat');
   await page.click('#model');
   await page.getByText('KeyOneDay · Sonnet 5',{exact:true}).waitFor();
   assert.equal(count,1);assert.deepEqual(steps,['key','model','model']);
   assert.equal(await page.locator('#messages pre').count(),1);
   await page.click('#tools summary');await page.waitForSelector('#profiles');
   assert.deepEqual(errors,[]);
   await page.close();console.log('Mango OK',width,dark?'dark':'light');
  }
 }finally{globalThis.fetch=original;await browser?.close();await fs.rm(work,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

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
const core=require('../packages/core/index.cjs');
const theme=dark=>':root{--vscode-font-family:"DejaVu Sans",sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:monospace;'+
 (dark?'--vscode-foreground:#f1f1fa;--vscode-sideBar-background:#191a23;--vscode-textBlockQuote-background:#262733;--vscode-input-background:#22232d;--vscode-panel-border:#383947;--vscode-descriptionForeground:#b4b5c5;':
 '--vscode-foreground:#242538;--vscode-sideBar-background:#fcfcff;--vscode-textBlockQuote-background:#f0f1f6;--vscode-input-background:#fff;--vscode-panel-border:#dbdcea;--vscode-descriptionForeground:#545468;')+
 '--vscode-focusBorder:#9175f5;--vscode-list-hoverBackground:#835fee19;}';
async function main(){
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'artex-panel-'));
 let browser;
 try{
  const project=path.join(work,'example'),file=path.join(project,'src','cart.ts');
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'export const cart = [];');
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  for(const width of [224,256,320,400]){
   const dark=width===400,page=await browser.newPage({viewport:{width,height:850}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   const doc={uri:{scheme:'file',fsPath:file},isDirty:true,version:1,getText:()=>'// cart\n'.repeat(12)};
   vscode.window.activeTextEditor={document:doc,selection:{isEmpty:false,start:{line:3,character:0},end:{line:10,character:0}}};
   vscode.workspace={workspaceFolders:[{uri:{scheme:'file',fsPath:project}}],isTrusted:true,textDocuments:[doc],
    getConfiguration:()=>({get:(key,fallback)=>({localModel:true,model:'synthetic',budget:1})[key]??fallback})};
   const controller=new Assistant({globalStorageUri:{fsPath:path.join(work,String(width))},extensionUri,subscriptions:[]});
   await controller.restorePromise;
   let count=0,listener;
   const provider={local:true,ceiling:()=>0,async complete(){count++;return {text:'Пример объяснения',costUsd:0,toolCalls:[]};}};
   controller.core=()=>({...core,createSession:options=>core.createSession({...options,provider})});
   const webview={cspSource:"'self'",asWebviewUri:file=>'https://mango.test/'+path.basename(file),
    onDidReceiveMessage:fn=>{listener=fn;return {dispose(){}};},postMessage:()=>{}};
   controller.resolveWebviewView({webview});
   webview.postMessage=m=>page.evaluate(message=>window.postMessage(message,'*'),m).catch(e=>errors.push(e.message));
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
   for(const value of ['review','auto']){
    const layout=await page.locator('#mode').evaluate((el,v)=>{
     el.value=v;
     const s=getComputedStyle(el);
     const ctx=document.createElement('canvas').getContext('2d');
     ctx.font=s.font;
     const text=el.selectedOptions[0].text;
     const available=el.clientWidth-parseFloat(s.paddingInlineStart)-parseFloat(s.paddingInlineEnd);
     return {text,available,width:Math.ceil(ctx.measureText(text).width)};
    },value);
    assert(layout.available>=layout.width,JSON.stringify({viewport:width,...layout}));
   }
   await page.locator('#mode').evaluate(el=>{el.value='review'});
   if(width<320){await page.close();console.log('Compact Mango modes OK, width',width);continue;}
   await page.click('#use-artex');await page.waitForSelector('#artex:not([hidden])');
   assert.equal(await page.textContent('#artex-name'),'src/cart.ts');assert.match(await page.textContent('#artex-scope'),/4–10/);
   assert.equal(await page.isVisible('#mango-mode'),false);
   await page.click('#artex-tests');await page.fill('#prompt','Проверь расчёт скидки для пустой корзины и заказа из трёх товаров.');
   assert.equal(count,0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:path.join(root,'.runtime','artex-'+width+'.png'),fullPage:true});
   doc.version++;await page.click('#send');await page.getByText(/проект изменился/).waitFor();
   assert.equal(count,0);assert.match(await page.inputValue('#prompt'),/скидки/);
   await page.click('#artex-refresh');await page.getByText('Локальная модель').waitFor();
   await page.click('#artex-explain');await page.fill('#prompt','');await page.click('#send');
   await page.getByText('Пример объяснения').waitFor();assert.equal(count,1);
   assert.equal(await page.textContent('#messages .assistant small'),'Artex');
   await page.click('#use-mango');await page.waitForSelector('#mango-mode');
   assert.equal(await page.isVisible('#artex'),false);assert.deepEqual(errors,[]);
   await page.close();console.log('Artex UI OK, width',width);
  }
 }finally{await browser?.close();await fs.rm(work,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
const {chromium}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),media=path.join(root,'extensions/mango/media');
async function main(){
  const server=http.createServer(async(req,res)=>{
    try{if(req.url==='/'){const html=(await fs.readFile(path.join(media,'workbench.html'),'utf8')).replaceAll('{{nonce}}','testnonce').replaceAll('{{source}}',"'self'").replaceAll('{{style}}','/workbench.css').replaceAll('{{script}}','/workbench.js');res.setHeader('Content-Type','text/html');res.end(html);}else if(['/workbench.js','/workbench.css'].includes(req.url)){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');res.end(await fs.readFile(path.join(media,req.url.slice(1))));}else{res.statusCode=404;res.end();}}catch{res.statusCode=500;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
    for(const width of [390,900,1440]){
      const page=await browser.newPage({viewport:{width,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
      // This explicitly substitutes only VS Code's webview message boundary.
      await page.addInitScript(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.evaluate(()=>window.postMessage({type:'state',root:'mango-example',plans:[{id:'plan1',title:'Улучшить API',steps:[{text:'Проверить контракты',status:'todo'}]}],history:[{id:'history1',title:'Разбор ошибки',status:'completed',time:'2026-12-12'}],report:{title:'Карта проекта',text:'Локальные результаты',files:[{path:'src/app.js',line:12,detail:'GET /api/items'}]}}));
      await page.getByRole('button',{name:'src/app.js:12'}).click();assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{action:'openFile',path:'src/app.js',line:12});
      await page.locator('#title').fill('Добавить поиск');await page.locator('#steps').fill('Проверить API\nДобавить тест');await page.getByRole('button',{name:'Сохранить план'}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'createPlan');
      await page.getByRole('button',{name:'Mango / Codex / Cline'}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'assistant');
      await page.getByRole('button',{name:'Правила проекта',exact:true}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'rules');
      await page.locator('#query').fill('function');await page.getByRole('button',{name:'Найти',exact:true}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).query,'function');
      await page.evaluate(()=>window.postMessage({type:'error',message:'<img src=x onerror=alert(1)>'}));await page.waitForFunction(()=>document.getElementById('status').textContent.includes('<img'));assert.equal(await page.locator('#status img').count(),0);assert.match(await page.locator('#status').textContent(),/<img/);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow at '+width);assert.deepEqual(errors,[]);
      await page.evaluate(()=>window.postMessage({type:'error',message:'Локальные инструменты готовы · план сохранён'}));await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Локальные инструменты готовы'));
      if(process.env.MANGO_SCREENSHOT_DIR){await fs.mkdir(process.env.MANGO_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.MANGO_SCREENSHOT_DIR,'workbench-'+width+'.png'),fullPage:true});}
      await page.close();
    }
    console.log('PASS: workbench Chromium 390/900/1440, navigation/forms, no overflow or script injection; VS Code boundary substituted.');
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

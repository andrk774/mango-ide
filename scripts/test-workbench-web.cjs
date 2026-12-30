'use strict';
const {chromium}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),media=path.join(root,'extensions/mango/media');
async function auditWorkbench(page, width) {
  await page.evaluate(source => { const script=document.createElement('script'); script.nonce='testnonce'; script.textContent=source; document.head.append(script); }, await fs.readFile(require.resolve('axe-core/axe.min.js'),'utf8'));
  const violations = await page.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: { type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa'] },
      resultTypes: ['violations']
    });
    return results.violations.map(({id,nodes})=>[id,nodes.map(n=>[n.target,n.failureSummary])]);
  });
  assert.deepEqual(violations, [], 'Accessibility at '+width+'px '+JSON.stringify(violations));
}
async function main(){
  const server=http.createServer(async(req,res)=>{
    try{if(req.url==='/'){const html=(await fs.readFile(path.join(media,'workbench.html'),'utf8')).replaceAll('{{nonce}}','testnonce').replaceAll('{{source}}',"'self'").replaceAll('{{style}}','/workbench.css').replaceAll('{{script}}','/workbench.js');res.setHeader('Content-Type','text/html');res.end(html);}else if(['/workbench.js','/workbench.css'].includes(req.url)){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');res.end(await fs.readFile(path.join(media,req.url.slice(1))));}else{res.statusCode=404;res.end();}}catch{res.statusCode=500;res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
    for(const width of [320,390,900,1440]){
      const page=await browser.newPage({viewport:{width,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
      // This explicitly substitutes only VS Code's webview message boundary.
      await page.addInitScript(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.evaluate(()=>window.postMessage({type:'state',root:'mango-example',plans:[{id:'plan1',title:'Улучшить API',steps:[{text:'Проверить контракты',status:'todo'}]}],history:[{id:'history1',title:'Разбор ошибки',status:'completed',time:'2026-12-12'}],report:{title:'Карта проекта',text:'Локальные результаты',files:[{path:'src/app.js',line:12,detail:'GET /api/items'}]}}));
      await page.locator('#plans article').first().waitFor();
      await auditWorkbench(page, width);
      for(const id of ['gitBash','gitBashCommands']){
        const button=page.locator('[data-dev="'+id+'"]');
        await button.click();
        assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{action:'developer',id});
        assert(await button.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Git action overflow at '+width);
      }
      await page.getByRole('button',{name:'src/app.js:12'}).click();assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{action:'openFile',path:'src/app.js',line:12});
      await page.locator('#title').fill('Добавить поиск');await page.locator('#steps').fill('Проверить API\nДобавить тест');await page.locator('#criteria').fill('Новый поиск работает');await page.locator('#require-check').check();await page.getByRole('button',{name:'Сохранить план'}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'createPlan');assert.equal((await page.evaluate(()=>window.sent.at(-1))).criteria,'Новый поиск работает');assert.equal((await page.evaluate(()=>window.sent.at(-1))).requireCheck,true);
      await page.evaluate(()=>window.postMessage({type:'state',plans:[],history:[],report:{title:'Карта',graph:{nodes:[{path:'src/service.py',routes:1,symbols:2}],edges:[],impacted:[],selected:null}}}));
      await page.getByRole('button',{name:'src/service.py',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{action:'impact',path:'src/service.py'});
      await page.evaluate(()=>window.postMessage({type:'state',plans:[{id:'blocked',title:'Ожидает предпосылку',queueState:'blocked',steps:[]},{id:'finished',title:'Уже принят',queueState:'completed',steps:[]}],history:[]}));
      await page.waitForFunction(()=>document.querySelectorAll('#plans article').length===2);
      for(const name of ['Продолжить с ИИ','Принять результат']){const buttons=page.getByRole('button',{name,exact:true});assert.equal(await buttons.count(),2);assert(await buttons.nth(0).isDisabled());assert(await buttons.nth(1).isDisabled());}
      for(const id of ['ai','symbols','database','docker','kubernetes','remote','catalog','autocomplete','studio','builder','projectDiff','repairBuild','palette']){
        await page.locator('button[data-dev="'+id+'"]').click();
        assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{action:'developer',id});
      }
      await page.evaluate(()=>window.postMessage({type:'state',plans:[],history:[],report:{title:'Большая карта',files:Array.from({length:1000},(_,n)=>({path:'src/file'+n+'.ts',line:1}))}}));
      await page.getByRole('button',{name:'Далее',exact:true}).click();
      await page.getByRole('button',{name:'src/file50.ts:1',exact:true}).click();
      assert.equal(await page.locator('#report .file').count(),50);
      assert.equal((await page.evaluate(()=>window.sent.at(-1))).path,'src/file50.ts');
      await page.locator('summary').first().click();
      await page.getByRole('button',{name:'Mango / Artex / Codex / Cline'}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'assistant');
      await page.getByRole('button',{name:'Правила проекта',exact:true}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).action,'rules');
      await page.locator('#query').fill('function');await page.getByRole('button',{name:'Найти',exact:true}).click();assert.equal((await page.evaluate(()=>window.sent.at(-1))).query,'function');
      await page.evaluate(()=>window.postMessage({type:'error',message:'<img src=x onerror=alert(1)>'}));await page.waitForFunction(()=>document.getElementById('status').textContent.includes('<img'));assert.equal(await page.locator('#status img').count(),0);assert.match(await page.locator('#status').textContent(),/<img/);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow at '+width);assert.deepEqual(errors,[]);
      await page.evaluate(()=>window.postMessage({type:'error',message:'Локальные инструменты готовы · план сохранён'}));await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Локальные инструменты готовы'));
      if(process.env.MANGO_SCREENSHOT_DIR){await fs.mkdir(process.env.MANGO_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.MANGO_SCREENSHOT_DIR,'workbench-'+width+'.png'),fullPage:true});}
      await page.close();
    }
    const {create}=require('../extensions/mango/tool-view');
    const {grid}=require('../extensions/mango/data-view');
    const panel={webview:{onDidReceiveMessage(){}},onDidDispose(){},reveal(){}};
    const host={workspace:{isTrusted:true},extensions:{getExtension(){}},ViewColumn:{},window:{createWebviewPanel:()=>panel}};
    const view=create(host,{subscriptions:[]},assert.fail);
    for(const width of [320,900,1440]){
      const page=await browser.newPage({viewport:{width,height:800}});
      await page.evaluate(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      require('../extensions/mango/catalog').register(host,{},view).catalog();
      await page.setContent(panel.webview.html);
      assert.equal(await page.locator('article').count(),require('../extensions/mango/tool-catalog').length);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('button[data-do="info"]').first().click();
      const msg=await page.evaluate(()=>window.sent[0]);
      assert.equal(msg.action,'info');assert.equal(msg.id,0);assert.equal(msg.nonce.length,36);
      await page.goto('about:blank');
      await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage:()=>{}});});
      const table=grid({columns:['Code','Name','Details'],rows:[['a','<script>x</script>','b'.repeat(400)]]});
      view.show('data','SQLite · Sample','Только просмотр',['sql','execute','disconnect'],'<div class="split"><aside>Таблицы</aside><main>'+table+'</main></div>',()=>{});
      await page.setContent(panel.webview.html);
      assert.equal(await page.locator('td').nth(1).textContent(),'<script>x</script>');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'data view overflow at '+width);
      await page.goto('about:blank');
      await page.evaluate(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      const {render}=require('../extensions/mango/ai-center');
      const p={id:'test',providerKind:'openai',model:'<img src=x>'+('a'.repeat(120)),endpoint:'http://127.0.0.1:11434/v1',localModel:true,taskBudget:0.1};
      view.show('ai','Центр ИИ','Модели',[],render([p],p.id,{routes:{}},{events:[{type:'model.settled',costUsd:.02,tokens:32}],spent:.02,reserved:0,limit:1}),()=>{});
      await page.setContent(panel.webview.html);
      assert.equal(await page.locator('article img').count(),0);
      await page.getByRole('button',{name:'Спросить без файлов'}).click();
      assert.equal(await page.evaluate(()=>window.sent[0].action),'question');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'AI center overflow at '+width);
      assert.equal(await page.locator('.usage-bars progress').count(),3);
      await page.goto('about:blank');
      await page.evaluate(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      require('../extensions/mango/ui-studio').register(host,{},view,{}).studio();
      await page.setContent(panel.webview.html);
      assert.equal(await page.locator('.studio aside button').count(),8);
      assert.equal(await page.locator('.mu-status h2').textContent(),'Страница не найдена');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mango UI overflow at '+width);
      await page.locator('button[data-do="preview"]').nth(2).click();
      assert.deepEqual(await page.evaluate(()=>[window.sent[0].action,window.sent[0].id]),['preview',2]);
      await page.goto('about:blank');
      await page.evaluate(()=>{window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m)});});
      await require('../extensions/mango/hex-view').register(host,{},view).hex({scheme:'file',fsPath:__filename});
      await page.setContent(panel.webview.html);
      assert.equal(await page.locator('.hex-pane tbody tr').count(),32);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'HEX overflow at '+width);
      await page.locator('button[data-do="byte"]').nth(17).click();
      assert.deepEqual(await page.evaluate(()=>[window.sent[0].action,window.sent[0].id]),['byte',17]);
      await page.close();
    }
    const temporary=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'mango-visual-browser-'));
    try {
      const {capture}=require('../extensions/mango/visual-check'),{batch}=require('../extensions/mango/responsive-visual');
      let longLabel=true;
      const fixture=http.createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end('<html><body><div id="translation" data-i18n="long-label" style="width:120px;white-space:nowrap;overflow:hidden">'+(longLabel?'Очень длинный перевод названия функции для маленького экрана':'Label')+'</div></body></html>');});
      await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
      try {
        const url='http://127.0.0.1:'+fixture.address().port;
        const evidence=await batch(capture,{directory:temporary,url,executablePath:process.env.CHROME_PATH||chromium.executablePath(),sizes:[[390,844],[768,1024],[1440,900]]});
        longLabel=false;const after=await batch(capture,{directory:temporary,url,executablePath:process.env.CHROME_PATH||chromium.executablePath(),sizes:evidence.sizes});assert(after.captures.every((item,i)=>item.sha256!==evidence.captures[i].sha256&&!item.issues.some(x=>x.key==='long-label')));
        assert.equal(evidence.captures.length,3);for(const item of evidence.captures){assert(item.issues.some(i=>i.key==='long-label'&&i.kind==='content_overflow'));assert.equal(item.sha256.length,64);assert((await fs.stat(path.join(temporary,item.file))).size>1000);}
      }finally{await new Promise(resolve=>fixture.close(resolve));}
    }finally{await fs.rm(temporary,{recursive:true,force:true});}
    console.log('PASS: workbench Chromium 320/390/900/1440, navigation/forms, no overflow or script injection; VS Code boundary substituted.');
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

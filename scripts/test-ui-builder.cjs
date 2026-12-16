'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {html}=require('../extensions/mango/ui-builder');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1050,height:800}});
    page.setDefaultTimeout(8000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.log(m.text())}});
    await page.evaluate(()=>{window.calls=[];window.acquireVsCodeApi=()=>({postMessage:msg=>window.calls.push(msg)})});
    await page.setContent(await html('abcd12345678'));
    assert.equal(await page.locator('.mu-part').count(),5);
    const button=page.locator('#board button');
    const bounds=await button.boundingBox();
    await button.hover();await page.mouse.down();await page.mouse.move(bounds.x+220,bounds.y+42,{steps:5});await page.mouse.up();
    assert.notEqual(await page.locator('#x').inputValue(),'7.5');
    await page.click('#undo');
    assert.equal(await page.locator('#x').inputValue(),'7.5');
    await page.click('#shelf button:nth-child(5)');
    assert.equal(await page.locator('.mu-part').count(),6);
    await page.fill('#text','<img src=bad>');await page.locator('#text').blur();
    assert.equal(await page.locator('#board img').count(),0);
    await page.selectOption('#animation','float');
    await page.click('#play');
    assert.equal(await page.locator('#board .float').evaluate(e=>getComputedStyle(e).animationName),'mu-float');
    await page.click('#play');
    const png=await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=480;c.height=320;
      const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle='#ff8800';ctx.fillRect(20,10,440,90);ctx.fillStyle='#018831';ctx.fillRect(130,260,120,30);
      return c.toDataURL().split(',')[1];
    });
    await page.setInputFiles('#file',{name:'layout.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.waitForSelector('#overlay');
    assert.equal(await page.locator('.mu-part').count(),2);
    await page.click('#export');
    assert.match((await page.evaluate(()=>calls.at(-1))).text,/#ff8800/);
    await page.click('#undo');assert.equal(await page.locator('.mu-part').count(),6);
    await page.click('#app-tab');
    await page.fill('#result input','Первая');await page.click('#result form button');
    await page.check('#result li input');
    assert.equal(await page.locator('#result output').innerText(),'Готово 1 из 1');
    await page.click('#export');
    const source=(await page.evaluate(()=>calls.at(-1))).text;
    assert.match(source,/function startApp/);
    const exported=await browser.newPage();
    await exported.setContent(source);
    await exported.fill('input','<img src=bad>');await exported.click('form button');await exported.check('li input');
    assert.equal(await exported.locator('output').innerText(),'Готово 1 из 1');
    assert.equal(await exported.locator('li img').count(),0);
    await exported.click('li button');assert.equal(await exported.locator('li').count(),0);
    await page.fill('#brief','Счётчик «Мой бег» #ab4210');await page.click('#make');await page.click('#result button[value="1"]');
    assert.equal(await page.locator('#result output').innerText(),'1');
    await page.fill('#brief','Заметки «Дневник»');await page.click('#make');await page.fill('#result input','Тест');await page.click('#result form button');
    assert.equal(await page.locator('#result output').innerText(),'Записей 1');
    await page.setViewportSize({width:375,height:850});
    for(const selector of ['#app-tab','#canvas-tab']){
       await page.click(selector);
       assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    assert.deepEqual(errors,[]);
    console.log('Chromium UI, import, undo, drag, motion, templates, offline export, mobile overflow passed');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

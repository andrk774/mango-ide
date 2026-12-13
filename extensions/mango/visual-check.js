'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
function localUrl(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password)throw Error('Укажите адрес локального проекта: localhost, 127.0.0.1 или ::1');return u.href;}
async function capture({url,executablePath,output,width=1280,height=800,chromium}){
  url=localUrl(url);if(!executablePath)throw Error('Укажите mango.browserPath: путь к установленному Chromium');
  chromium??=require('playwright-core').chromium;
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
    await context.route('**/*',route=>{try{localUrl(route.request().url());return route.continue();}catch{return route.abort();}});
    const page=await context.newPage();await page.goto(url,{waitUntil:'networkidle',timeout:20000});
    await page.evaluate(()=>document.fonts.ready);
    const issues=await page.evaluate(()=>Array.from(document.querySelectorAll('body *')).flatMap(element=>{
      const r=element.getBoundingClientRect(),style=getComputedStyle(element);if(r.width<1||r.height<1||style.display==='none'||style.visibility==='hidden')return [];
      const clipped=element.clientWidth>0&&element.scrollWidth>element.clientWidth+2&&!['auto','scroll'].includes(style.overflowX),outside=r.right>innerWidth+2||r.left< -2;
      if(!clipped&&!outside)return [];return [{element:element.tagName.toLowerCase()+(element.id?'#'+element.id:''),key:element.getAttribute('data-i18n')||element.getAttribute('data-l10n-id')||null,kind:clipped?'content_overflow':'outside_viewport',text:(element.innerText||'').trim().slice(0,120)}];
    }).slice(0,100));
    const bytes=await page.screenshot({path:output,fullPage:false,animations:'disabled'});
    return {width,height,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),issues};
  }finally{await browser.close();}
}
async function open(v,context,assistant){return require('./responsive-visual').open(v,context,assistant,{capture,localUrl});}
module.exports={localUrl,capture,open};

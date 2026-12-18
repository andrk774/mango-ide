'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const layout=require('../media/layout-model');
const {register}=require('../ui-builder');

test('screenshot geometry comes from actual regions, flat images give no fabricated controls',()=>{
  const width=160,height=100,data=new Uint8ClampedArray(width*height*4).fill(255);
  assert.deepEqual(layout.trace({data,width,height}).parts,[]);
  for(let y=10;y<25;y++)for(let x=16;x<80;x++)data.set([23,91,158,255],(y*width+x)*4);
  const model=layout.trace({data,width,height});
  assert.equal(model.bg,'#ffffff');
  assert.deepEqual(model.parts,[layout.part('button',100,100,400,150,'#175b9e','Кнопка','none',8)]);
  assert.throws(()=>layout.trace({data,width:width+1,height}));
  assert.throws(()=>layout.trace({data,width:160,height:321}));
});
test('all blocks and motions export local markup, clamp bounds, escape captions and validate CSS',()=>{
  for(const kind of Object.keys(layout.labels)){
    for(const animation of Object.keys(layout.motion)){
      const p=layout.part(kind,900,990,300,150,'#888888;position:fixed','"><script>alert(1)</script>',animation,500);
      assert.equal(p.x,700);assert.equal(p.y,850);assert.equal(p.radius,100);
      const source=layout.layoutSource({...layout.sample(),parts:[p]});
      assert.doesNotMatch(source,/<script|position:fixed/);
      assert.match(source,/&lt;script&gt;/);
      assert.match(source,/prefers-reduced-motion/);
      assert(source.includes('mu-part '+animation));
    }
  }
  assert.throws(()=>layout.part('__proto__'));
  assert.throws(()=>layout.part('card',0,0,40,40,'#ffffff','abc','evil'));
});
test('text templates generate a functioning offline script without executable user text',()=>{
  for(const [brief,kind] of [['список покупок','tasks'],['заметки','notes'],['счётчик','counter']]){
    const app=layout.application(brief+' «</title><img src=x>» #43b2dd');
    assert.equal(app.kind,kind);assert.match(app.styles,/#43b2dd/);
    assert.doesNotMatch(app.source,/<img |https?:/);
    assert.equal(app.source.match(/<script>/g).length,1);
    assert.match(app.source,/function startApp/);
  }
  assert.throws(()=>layout.application('произвольный проект'),/Проект с ИИ/);
});
test('builder exports an unsaved document and needs trust, matching nonce and approval for a project',async()=>{
  let receive,doc,asked,allow=false;
  const panel={webview:{onDidReceiveMessage(fn){receive=fn;}},onDidDispose(){}};
  const v={ViewColumn:{},window:{createWebviewPanel:()=>panel,showTextDocument:d=>{doc=d;},showWarningMessage:()=>allow?'Создать с ИИ':undefined},workspace:{isTrusted:true,openTextDocument:d=>d}};
  const a={root:()=>'/fixture',workbench:{ask:(...args)=>{asked=args;}}};
  await register(v,{subscriptions:[]},null,a).builder();
  const nonce=panel.webview.html.match(/script nonce="([a-f0-9]+)"/)[1];
  const req={action:'export',nonce,text:'<p>Hello</p>'};
  await receive({...req,nonce:'invalid'});assert(!doc);
  v.workspace.isTrusted=false;await receive(req);assert(!doc);
  v.workspace.isTrusted=true;await receive(req);assert.deepEqual(doc,{language:'html',content:req.text});
  req.action='project';req.text='Заметки';
  await receive(req);assert(!asked);
  allow=true;await receive(req);
  assert.match(asked[0],/Заметки/);assert.deepEqual(asked.slice(1),[[],'fix']);
});

test('Mango Code draft only opens JSON and pins selected published files to the local commit',async()=>{
  const {applicationDraft}=require('../mango-code');
  const core=require('../../../packages/core/index.cjs');
  const git={identity:async()=>({repo:'someone/app',source_sha:'a'.repeat(40),branch:'main'}),committedContext:async(root,ws,files,sha)=>{assert.deepEqual(files,['README.md']);assert.equal(sha,'a'.repeat(40));}};
  const v={window:{showInputBox:async o=>o.value},workspace:{getConfiguration:()=>({get:(_,fallback)=>fallback})}};
  const ws={list:async()=>['README.md']};
  const a={root:()=>'/project',clean:String,core:()=>core,workbench:{workspace:()=>ws,chooseFiles:async()=>['README.md'],draft:(text,lang)=>{assert.equal(lang,'json');return JSON.parse(text);}}};
  const draft=await applicationDraft(v,a,'Тёмный календарь',git);
  assert.equal(draft.repo,'someone/app');assert.equal(draft.branch,'main');
  assert.deepEqual(draft.files,['README.md']);assert.deepEqual(draft.new_files,['mango-app.html']);
  assert.equal(draft.expected_source_sha,'a'.repeat(40));assert.equal(draft.kind,'fix');
  assert.match(draft.prompt,/Тёмный календарь/);
  ws.list=async()=>['mango-app.html'];
  await assert.rejects(applicationDraft(v,a,'Тёмный календарь',git),/уже существует/);
});

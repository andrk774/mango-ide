'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Profiles,config,cleanProfile}=require('../ai-profiles');
const {make}=require('../ai-requests');
const {Ledger}=require('../../../packages/core/ledger.cjs');
const {decode}=require('../team11');

const profile={model:'main',planModel:'planner',endpoint:'https://example.invalid/v1',
  providerKind:'anthropic',taskBudget:0.25,inputPrice:2,outputPrice:7,cachePrices:{main:{read:0.25}}};
const usage={input_tokens:7,output_tokens:5,cache_creation_input_tokens:100,cache_read_input_tokens:1000};

test('cache rates are optional, profile-specific and never inherited from another model',()=>{
  const v={workspace:{getConfiguration:()=>({get:()=>({main:{read:19}})})}};
  assert.equal(config(v,{model:'main'}).get('cachePrices'),undefined);
  assert.throws(()=>cleanProfile({...profile,cachePrices:{main:{read:-1}}}),/Invalid cache price/);
  assert.throws(()=>cleanProfile({...profile,cachePrices:{main:{read:null}}}),/Invalid cache price/);
  const p=cleanProfile(profile);
  assert.deepEqual(make(p,'fixture',128).cacheRates,{read:.25});
  assert.deepEqual(make({...p,model:'planner'},'fixture',128).cacheRates,{});
  assert.equal(require('../package.json').contributes.configuration.properties['mango.cachePrices'].scope,'application');
});

test('AI Center updates only the chosen model, including zero prices, and cancels atomically',async()=>{
  const db=new Map(),context={globalStorageUri:{fsPath:__dirname},
    globalState:{get:(k,def)=>structuredClone(db.get(k)??def),update:async(k,value)=>db.set(k,structuredClone(value))}};
  const a={context,publish(){},root:()=>__dirname,core:()=>({Ledger:class extends Ledger{constructor(){super(1);}}})};
  const inputs=['0','2,5','8'];
  const v={workspace:{getConfiguration:()=>({get:(_,def)=>def})},window:{
    showQuickPick:async models=>models.find(m=>m==='planner'),
    showInputBox:async options=>{
      assert.match(options.title,/planner/);
      assert(options.validateInput('-1'));assert(options.validateInput('Infinity'));
      assert.equal(options.validateInput(''),null);assert.equal(options.validateInput('0'),null);
      return inputs.shift();
    }
  }};
  const profiles=a.profiles=new Profiles(v,a);
  await profiles.add(profile,'fixture',false);
  let action;
  await require('../ai-center').register(v,context,{show:(_id,_title,_desc,_actions,html,dispatch)=>{
    assert.match(html,/data-do="cachePrices"/);action=dispatch;
  }},a).ai();
  await action('cachePrices',0);
  const saved={main:{read:.25},planner:{read:0,write:2.5,write1h:8}};
  assert.deepEqual(new Profiles(v,a).current.cachePrices,saved);
  inputs.push('3',undefined);
  await action('cachePrices',0);
  assert.deepEqual(profiles.current.cachePrices,saved);
  inputs.push('','','');
  await action('cachePrices',0);
  assert.deepEqual(profiles.current.cachePrices,profile.cachePrices);
  assert.equal(a.key,'fixture');
});

test('Team panel counts Anthropic cache buckets and uses configured native cache prices',async t=>{
  assert.equal(decode('anthropic',{content:[{text:'ok'}],usage}).tokens,1112);
  const settings={...profile,budget:1,cachePrices:{main:{read:0,write:2.5}}};
  let open,receive,reply;
  const webview={asWebviewUri:x=>x,cspSource:'test',onDidReceiveMessage:fn=>{receive=fn},postMessage:r=>{reply=r}};
  const v={commands:{registerCommand:(_,fn)=>{open=fn}},
    workspace:{onDidChangeWorkspaceFolders:()=>{},getConfiguration:()=>({get:(k,def)=>settings[k]??def})},
    window:{showWarningMessage:async()=>'Разрешить',createWebviewPanel:()=>({onDidDispose(){},webview})},
    Uri:{joinPath:(...args)=>args.join('/')},ViewColumn:{Beside:1}};
  const book=new Ledger(1);
  const controller={root:()=>__dirname,key:'fixture-key',clean:s=>s,core:()=>({Ledger:class{constructor(){return book;}}})};
  const context={subscriptions:[],extensionUri:'/mango',globalStorageUri:{fsPath:__dirname},globalState:{get(){},async update(){}}};
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,settings.endpoint+'/messages');
    return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:'ok'}],usage}));
  });
  require('../team11').register(v,context,controller);
  await open();
  await receive({id:randomUUID(),action:'confirm',data:{warning:'fixture'}});
  await receive({id:randomUUID(),action:'run',data:{provider:'native',online:true,prompt:'test',context:'',limit:128}});
  assert.deepEqual(reply.value,{text:'ok',tokens:1112});
  assert.equal(book.snapshot().spent,299/1e6);
  assert.equal(book.snapshot().events.at(-1).tokens,1112);
});

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {configure}=require('../model-settings');
const {Profiles,cleanProfile,stateKey}=require('../ai-profiles');
const {connect,isPack,keyError}=require('../keyoneday');

function fixture(supported=true){
  const secret=randomUUID(),slots=new Map(),steps=[],writes=[],opens=[],reads=[],saves=[],warnings=[];
  let data;
  function step(type){
    const next=steps.shift();
    assert.equal(next?.[0],type,'Unexpected prompt: '+type);
    return next[1];
  }
  function publicOnly(value){
    assert.equal(JSON.stringify(value).includes(secret),false,'Secret in persisted state or UI');
  }
  const v={
    workspace:{getConfiguration:()=>({})},
    commands:{async executeCommand(...args){opens.push(args);}},
    window:{
      async showInputBox(opts){
        publicOnly(opts);
        if(opts.password)assert.equal(opts.validateInput,keyError);
        return step(opts.password?'key':'custom');
      },
      async showQuickPick(items,opts){
        publicOnly([opts,items]);
        const choice=step('pick');
        if(choice===undefined)return;
        const item=items.find(x=>choice==='quick'?x.quick:choice==='custom'?x.custom:x.description===choice);
        assert.ok(item,'Expected selection '+choice);
        return item;
      },
      showWarningMessage(msg){publicOnly(msg);warnings.push(msg);}
    }
  };
  const globalState={
    get(k){assert.equal(k,stateKey);return structuredClone(data);},
    async update(k,value){
      assert.equal(k,stateKey);publicOnly(value);
      data=structuredClone(value);writes.push(data);
    }
  };
  const vault={
    supported,
    async load(slot){reads.push(slot);return slots.get(slot);},
    async save(key,slot){saves.push(slot);slots.set(slot,key);},
    async clear(slot){slots.delete(slot);}
  };
  function start(){
    const a={context:{globalState},vault,publish(){publicOnly(this.state);}};
    a.profiles=new Profiles(v,a);
    return a;
  }
  return {v,secret,steps,writes,opens,reads,saves,warnings,slots,start,vault,globalState};
}

test('quick configure saves only the key in the vault and switching after restart keeps the profile',async()=>{
  const f=fixture(),a=f.start();
  f.steps.push(['pick','quick'],['key','  '+f.secret+'  '],['pick','claude-sonnet-5']);
  const p=await configure(f.v,a);
  assert.ok(isPack(p));
  assert.equal(p.model,'claude-sonnet-5');
  assert.equal(p.persist,true);
  const slot='mango.ai.'+p.id+'.key';
  assert.equal(f.slots.get(slot),f.secret);
  assert.deepEqual(f.writes[0],{list:[p],active:p.id,routes:{}});
  const b=f.start();
  b.key=await b.profiles.restore();
  assert.equal(b.key,f.secret);
  f.steps.push(['pick','claude-opus-5']);
  const switched=await connect(f.v,b,true);
  assert.deepEqual(switched,{...p,model:'claude-opus-5'});
  assert.deepEqual(b.profiles.list,[switched]);
  assert.deepEqual(await b.profiles.route('chat'),{p:switched,key:f.secret});
  f.steps.push(['pick',undefined]);
  assert.equal(await connect(f.v,b,true),undefined);
  assert.deepEqual(b.profiles.current,switched);
  assert.deepEqual(f.steps,[]);
  assert.deepEqual(f.opens,[['mango.open'],['mango.open']]);
  assert.equal(f.writes.length,2);
  assert.deepEqual(f.saves,[slot]);
  assert.deepEqual(f.reads,[slot]);
});

test('direct setup accepts a custom Claude ID and keeps a session-only key out of storage',async()=>{
  const f=fixture(false),a=f.start();
  f.steps.push(['key',f.secret],['pick','custom'],['custom',' claude-test-1.2 ']);
  const p=await connect(f.v,a,true);
  assert.equal(p.model,'claude-test-1.2');
  assert.equal(p.persist,false);
  assert.equal((await a.profiles.route('chat')).key,f.secret);
  assert.equal(await f.start().profiles.restore(),'');
  assert.deepEqual(f.saves,[]);
  assert.deepEqual(f.reads,[]);
  assert.deepEqual(f.opens,[['mango.open']]);
});

test('cancel at every setup prompt or reject malformed keys and models without writes',async()=>{
  const f=fixture(),a=f.start();
  for(const steps of [[['key',undefined]],[['key',f.secret],['pick',undefined]],
    [['key',f.secret],['pick','custom'],['custom',undefined]]]){
    f.steps.push(...steps);
    assert.equal(await connect(f.v,a,true),undefined);
  }
  for(const bad of ['','short','https://example.org',f.secret+' '+f.secret,f.secret+'\n'+f.secret,'x'.repeat(1025)]){
    assert.ok(keyError(bad));
    f.steps.push(['key',bad]);
    await assert.rejects(connect(f.v,a,true),/API-ключ/);
  }
  for(const model of ['other-model','claude-invalid name','claude-'+f.secret]){
    f.steps.push(['key',f.secret],['pick','custom'],['custom',model]);
    await assert.rejects(connect(f.v,a,true),/модели/);
  }
  assert.deepEqual(f.steps,[]);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.saves,[]);
  assert.deepEqual(f.opens,[]);
  assert.equal(a.profiles.memory.size,0);
});

test('pack metadata cannot redirect a restored or in-memory key to another provider',async()=>{
  const f=fixture(),a=f.start();
  f.steps.push(['key',f.secret],['pick','claude-sonnet-5.6']);
  const p=await connect(f.v,a,true);
  assert.deepEqual(cleanProfile({...p,taskBudget:1,inputPrice:1,outputPrice:1,planModel:'other',
    cachePrices:{},pricingSource:'other'}),cleanProfile(p));
  for(const change of [{endpoint:'https://api.keyoneday.ru.example.org/v1'},
    {endpoint:p.endpoint+'?next=other'},{endpoint:'http://api.keyoneday.ru/v1'},
    {endpoint:p.endpoint+'/other'},{localModel:true},{providerKind:'openai'},
    {billingMode:'other'},{model:'not-a-claude-model'}]){
    const modified={...p,...change};
    assert.throws(()=>cleanProfile(modified));
    await f.globalState.update(stateKey,{active:p.id,list:[modified],routes:{}});
    await assert.rejects(f.start().profiles.restore(),/KeyOneDay/);
    await assert.rejects(a.profiles.route('chat'),/KeyOneDay/);
  }
  assert.deepEqual(f.reads,[]);
});

test('a failed profile write rolls back the vault slot and never opens the assistant',async()=>{
  const f=fixture(),a=f.start();
  f.globalState.update=async()=>{throw Error('store unavailable');};
  f.steps.push(['key',f.secret],['pick','claude-sonnet-5']);
  await assert.rejects(connect(f.v,a,true),/store unavailable/);
  assert.equal(f.saves.length,1);
  assert.equal(f.slots.size,0);
  assert.equal(a.profiles.memory.size,0);
  assert.deepEqual(f.opens,[]);
});

test('vault failure removes a partial save and falls back to session-only access',async()=>{
  const f=fixture(),a=f.start();
  const save=f.vault.save;
  f.vault.save=async(...args)=>{await save(...args);throw Error('vault unavailable');};
  f.steps.push(['key',f.secret],['pick','claude-sonnet-5']);
  const p=await connect(f.v,a,true);
  assert.equal(p.persist,false);
  assert.equal(f.slots.size,0);
  assert.equal(f.warnings.length,1);
  assert.equal(a.key,f.secret);
  assert.equal(await f.start().profiles.restore(),'');
});

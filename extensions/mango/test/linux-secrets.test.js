'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SecretStore}=require('../secret-store');
function fixture(attest){const map=new Map(),calls=[];const backend={get:async key=>{calls.push('get');return map.get(key);},store:async(key,value)=>{calls.push('store');map.set(key,value);},delete:async key=>map.delete(key)};return {vault:new SecretStore(backend,'linux',attest),map,calls};}
const secure={version:1,platform:'linux',available:true,storageType:'persisted',provider:'gnome_libsecret'};
test('Linux protected backend round trip and deletion',async()=>{const f=fixture(async()=>secure);await f.vault.save('synthetic');assert.equal(await f.vault.load(),'synthetic');await f.vault.clear();assert.equal(await f.vault.load(),null);});
test('Linux rejects plaintext, unknown, absent, memory and unavailable backends before secret access',async()=>{
 for(const status of [null,{}, {...secure,provider:'basic_text'},{...secure,provider:'unknown'},{...secure,available:false},{...secure,storageType:'in-memory'},{...secure,platform:'other'},{...secure,version:2}]){const f=fixture(async()=>status);await assert.rejects(f.vault.save('synthetic'));await assert.rejects(f.vault.load());assert.deepEqual(f.calls,[]);}
 const f=fixture(async()=>{throw Error('bridge unavailable');});await assert.rejects(f.vault.save('synthetic'));assert.deepEqual(f.calls,[]);
});
test('backend loss during save cannot be reported as successful persistence',async()=>{let calls=0;const f=fixture(async()=>++calls===1?secure:{...secure,available:false});await assert.rejects(f.vault.save('synthetic'));assert.deepEqual(f.calls,['store']);});

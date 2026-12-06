const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {review}=require('../codex-review');
test('Codex review is read-only, disables web/network, forwards cancellation and returns completed text',async()=>{
  const cancel=new AbortController();const signal=cancel.signal;let options;
  class Codex{startThread(o){options=o;return {async runStreamed(prompt,run){assert.equal(run.signal.aborted,false);cancel.abort();assert.equal(run.signal.aborted,true);return {events:(async function*(){yield {type:'item.completed',item:{type:'agent_message',text:'Проверено'}};})()}}}}}
  assert.equal(await review({sdk:{Codex},root:path.resolve('.'),prompt:'review',key:'fixture',model:'fixture',endpoint:'https://example.test/v1',signal}),'Проверено');
  assert.equal(options.sandboxMode,'read-only');assert.equal(options.approvalPolicy,'never');
  assert.equal(options.networkAccessEnabled,false);assert.equal(options.webSearchMode,'disabled');
});
test('Empty or failed review cannot be shown as success',async()=>{
  for(const event of [{type:'turn.failed'},{type:'turn.completed'}]){
    class Codex{startThread(){return {async runStreamed(){return {events:(async function*(){yield event;})()}}}}}
    await assert.rejects(review({sdk:{Codex},root:path.resolve('.'),prompt:'review',key:'fixture',model:'fixture',endpoint:'https://example.test/v1'}));
  }
});

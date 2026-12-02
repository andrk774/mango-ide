'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {assess}=require('./security-audit.cjs');
const report=()=>({metadata:{vulnerabilities:{critical:0,high:2,moderate:0,low:0}},advisories:{}});
test('malformed/network-error responses cannot pass',()=>{for(const value of [{},{error:'registry unavailable'}, {metadata:{vulnerabilities:{}}}])assert.throws(()=>assess(value));});
test('critical metadata blocks even without advisory details',()=>{const r=report();r.metadata.vulnerabilities.critical=1;assert.equal(assess(r).passed,false);});
test('critical advisory blocks even if count is inconsistent',()=>{const r=report();r.advisories.x={severity:'critical',module_name:'example'};assert.equal(assess(r).passed,false);});
test('negative or string counts cannot pass',()=>{for(const count of [-1,'0']){const r=report();r.metadata.vulnerabilities.critical=count;assert.throws(()=>assess(r));}});
test('HIGH is reported distinctly from critical gate result',()=>{const r=assess(report());assert.equal(r.passed,true);assert.equal(r.counts.high,2);});

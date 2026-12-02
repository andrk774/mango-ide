'use strict';
// Compare the complete generated identity with the frozen pre-Linux baseline.
// The fixture isolates identity generation; build patches are tested by builds.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const cp=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const baseline='968bb1be4eae7317f8b38dd1638f1b135c5bcb91';
const before=cp.execFileSync('git',['show',baseline+':scripts/build-brand.cjs'],{cwd:root,encoding:'utf8'});
const after=fs.readFileSync(path.join(__dirname,'build-brand.cjs'),'utf8');
function identity(script,platform){
 const source=path.join(root,'vendor','identity-fixture');
 const upstream=JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json')));
 let output,exited=false;const sentinel={};
 const fixtureFs={readFileSync(file){return file===path.join(source,'package.json')?JSON.stringify({version:upstream.version}):fs.readFileSync(file);},writeFileSync(file,value){assert.equal(file,path.join(source,'product.json'));output=value;}};
 const sandbox={__dirname,console:{log(){}},process:{platform,argv:['node','build-brand.cjs',source,'--product-only'],exit(code){assert.equal(code,0);exited=true;throw sentinel;}},require(name){if(name==='node:fs')return fixtureFs;if(name==='node:path')return path;if(name==='./build-patches.cjs')return {applyPatches(){}};throw Error('Unexpected fixture import '+name);}};
 try{vm.runInNewContext(script,sandbox,{timeout:5000});}catch(error){if(error!==sentinel)throw error;}
 assert.ok(exited);return output;
}
for(const platform of ['win32','darwin'])assert.equal(identity(after,platform),identity(before,platform),platform+' identity changed');
const expected=JSON.parse(identity(before,'linux'));delete expected.quality;
assert.deepEqual(JSON.parse(identity(after,'linux')),expected);
console.log(JSON.stringify({status:'PASS',baseline,windowsIdentity:'byte-identical',macIdentity:'byte-identical',linuxDifference:['quality omitted'],scope:'Full product identity regression; runtime sandbox code unchanged'}));

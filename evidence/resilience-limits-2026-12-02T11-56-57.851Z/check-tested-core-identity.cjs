'use strict';
// Read-only provenance guard. Package-to-package comparisons always use raw bytes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function sourceComparison(packaged,source,relative){
 const packagedBytes=fs.readFileSync(packaged),sourceBytes=fs.readFileSync(source);
 const packagedSha256=sha256(packagedBytes),sourceSha256=sha256(sourceBytes);
 // Only CRLF -> LF is allowed; no trimming, BOM stripping or other rewriting.
 const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
 const packagedNormalizedSha256=sha256(decoder.decode(packagedBytes).replaceAll('\r\n','\n'));
 const sourceNormalizedSha256=sha256(decoder.decode(sourceBytes).replaceAll('\r\n','\n'));
 assert.equal(packagedNormalizedSha256,sourceNormalizedSha256,'Packaged/source content differs: '+relative);
 return {path:relative,packagedSha256,sourceSha256,packagedNormalizedSha256,sourceNormalizedSha256,comparison:packagedSha256===sourceSha256?'raw-exact':'CRLF-to-LF-only'};
}
function inspectPayload(app,sourceRoot){
 app=fs.realpathSync(app);const extension=path.join(app,'resources/app/extensions/mango'),core=path.join(extension,'core');
 const names=fs.readdirSync(core,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.cjs')).map(e=>e.name).sort();
 assert(names.includes('index.cjs')&&names.length>0,'Missing packaged core');
 const packagedCoreHashes=Object.fromEntries(names.map(name=>[name,sha256(fs.readFileSync(path.join(core,name)))]));
 const packagedPolicySha256=sha256(fs.readFileSync(path.join(extension,'policy.js')));
 const result={app,packagedCoreHashes,packagedPolicySha256,sourceComparison:[]};
 if(sourceRoot){
  const sourceNames=fs.readdirSync(path.join(sourceRoot,'packages/core'),{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.cjs')).map(e=>e.name).sort();
  assert.deepEqual(names,sourceNames,'Packaged/source core file sets differ');
  for(const name of names)result.sourceComparison.push(sourceComparison(path.join(core,name),path.join(sourceRoot,'packages/core',name),'core/'+name));
  result.sourceComparison.push(sourceComparison(path.join(extension,'policy.js'),path.join(sourceRoot,'extensions/mango/policy.js'),'policy.js'));
 }
 return result;
}
function compareReference(app,referenceReport){
 const reference=readJson(referenceReport);assert.equal(reference.status,'PASS','Reference run must have completed successfully');
 assert(reference.packagedCoreHashes&&typeof reference.packagedCoreHashes==='object','Reference lacks tested core hashes');
 assert.match(reference.packagedPolicySha256||'',/^[a-f0-9]{64}$/,'Reference lacks tested policy hash');
 const actual=inspectPayload(app),names=Object.keys(reference.packagedCoreHashes).sort();
 assert.deepEqual(Object.keys(actual.packagedCoreHashes).sort(),names,'Tested/application core file sets differ');
 for(const name of names){assert.match(name,/^[\w.-]+\.cjs$/);assert.equal(actual.packagedCoreHashes[name],reference.packagedCoreHashes[name],'Raw tested core mismatch: '+name);}
 assert.equal(actual.packagedPolicySha256,reference.packagedPolicySha256,'Raw tested policy mismatch');
 return {...actual,referenceReport:path.resolve(referenceReport),referenceReportSha256:sha256(fs.readFileSync(referenceReport)),referenceRunId:reference.runId,comparison:'raw-exact; no line-ending normalization between packaged payloads',status:'PASS'};
}
module.exports={inspectPayload,compareReference,sourceComparison};
if(require.main===module){
 const args=process.argv.slice(2),option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
 const app=option('--app'),reference=option('--reference-report'),out=option('--out');let report;
 try{assert(app&&reference&&out,'Usage: --app <application> --reference-report <successful core/limits report> --out <report.json>');report=compareReference(app,reference);}
 catch(error){report={status:'FAIL',app,referenceReport:reference,error:error.message};process.exitCode=1;}
 report.completedAt=new Date().toISOString();
 if(out){fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify({status:report.status,error:report.error,out}));
}

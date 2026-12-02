'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const esbuild=require(path.join(source,'build/node_modules/esbuild'));
const manifestFile=path.join(root,'patches/code-oss-mango-build.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
const checks=[];
const pass=(name,details={})=>{checks.push({name,status:'passed',...details});console.log('PASS '+name);};
function bundle(file,format='cjs'){return esbuild.buildSync({entryPoints:[path.join(source,file)],bundle:true,packages:'external',platform:'node',format,write:false,metafile:true,logLevel:'silent'});}
function load(file,vscode){const r=bundle(file);const m=new Module(path.join(source,'runtime-disabled-check.cjs'),module);m.filename=path.join(source,'runtime-disabled-check.cjs');m.paths=Module._nodeModulePaths(source);const original=m.require.bind(m);m.require=n=>n==='vscode'?vscode:original(n);m._compile(r.outputFiles[0].text,m.filename);return m.exports;}
(async()=>{
let replacements=0;
for(const f of manifest.files){const current=fs.readFileSync(path.join(source,f.path),'utf8');let original=current;
for(const r of [...f.replacements].reverse()){assert.equal(original.split(r.after).length-1,1,f.path+' reverse context');original=original.replace(r.after,r.before);}
for(const r of f.replacements){assert.equal(original.split(r.before).length-1,1,f.path+' original context');assert.equal(original.split(r.after).length-1,0,f.path+' already-patched context');original=original.replace(r.before,r.after);replacements++;}assert.equal(original,current);
if(f.path.endsWith('.ts'))esbuild.transformSync(current,{loader:'ts',tsconfigRaw:{compilerOptions:{experimentalDecorators:true}}});
}
pass('strict patch reverse/reapply contexts and TypeScript syntax',{files:manifest.files.length,replacements});
for(const file of ['src/vs/platform/agentHost/node/tunnelAgentHostService.ts','src/vs/platform/agentHost/node/agentHostMain.ts','src/vs/platform/agentHost/node/agentHostServerMain.ts']){
const r=bundle(file,'esm');const forbidden=Object.values(r.metafile.outputs).flatMap(x=>x.imports).filter(x=>/@microsoft\/(copilot-sdk|dev-tunnels)|@github\/copilot|@vscode\/(copilot-api|dev-tunnels)|@azure\/msal/.test(x.path));assert.deepEqual(forbidden,[],file);pass('runtime imports exclude removed SDKs',{entrypoint:file});}
let authCalls=0;const vscode={extensions:{getExtension:()=>undefined},authentication:{getSession:()=>{authCalls++;throw Error('Unexpected authentication');},getAccounts:()=>{authCalls++;throw Error('Unexpected authentication');}}};
const {MicrosoftAuthentication}=load('extensions/github-authentication/src/common/microsoftAuthentication.ts',vscode);const auth=new MicrosoftAuthentication();assert.deepEqual(await auth.getAccounts(),[]);assert.equal(await auth.getToken({silent:true,account:{id:'synthetic',label:'synthetic'}}),undefined);await assert.rejects(()=>auth.getToken({forceNewSession:true}),/not included/);assert.equal(authCalls,0);pass('GitHub survives absent Microsoft provider',{authenticationCalls:authCalls});
let fetchCalls=0;const {CopilotApiService}=load('src/vs/platform/agentHost/node/shared/copilotApiService.ts');const api=new CopilotApiService(()=>{fetchCalls++;throw Error('Unexpected network');},{},{},{},{});
assert.deepEqual(await api.models('synthetic'),[]);assert.equal(await api.resolveApiEndpoint('synthetic'),undefined);assert.equal((await api.resolveRestrictedTelemetryContext('synthetic')).restrictedTelemetryEnabled,false);
for(const method of ['countTokens','responses','utilityChatCompletion','refreshCopilotUser'])await assert.rejects(()=>api[method]('synthetic',{}),/not included/);
await assert.rejects(()=>api.messages('synthetic',{stream:false}),/not included/);await assert.rejects(async()=>{for await(const item of api.messages('synthetic',{stream:true}))void item;},/not included/);assert.equal(fetchCalls,0);api.dispose();pass('CAPI preserves constructor and rejects unavailable requests',{fetchCalls});
const {loadDevTunnelsWeb}=load('src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devTunnelsWebLoader.ts');await assert.rejects(()=>loadDevTunnelsWeb(),/not included/);pass('Azure browser tunnel loader is unavailable');
const flows=fs.readFileSync(path.join(source,'extensions/github-authentication/src/flows.ts'),'utf8');assert.match(flows,/GitHub Personal Access Token[^\n]*password: true/);pass('GitHub PAT input masks entered token');
const report={generatedAt:new Date().toISOString(),manifestSha256:crypto.createHash('sha256').update(fs.readFileSync(manifestFile)).digest('hex'),status:'passed',checks,limitations:['No external GitHub/OpenAI authentication or API requests performed','Final packaged ASAR inventory and semantic TypeScript checks run separately by root']};
fs.writeFileSync(path.join(__dirname,'runtime-integration-removal-evidence.json'),JSON.stringify(report,null,2)+'\n');console.log('Evidence: .runtime/runtime-integration-removal-evidence.json');
})().catch(e=>{console.error(e);process.exitCode=1;});

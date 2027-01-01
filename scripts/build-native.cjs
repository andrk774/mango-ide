'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),source=path.join(root,'vendor/code-oss');
const targets={win32:'win32-x64',linux:'linux-x64',darwin:'darwin-arm64'};
const target=targets[process.platform];
const signing=require('./windows-signing.cjs'), signConfig=signing.configuration();
if(!target||process.arch!==(process.platform==='darwin'?'arm64':'x64'))throw Error('Native x64 Windows/Linux or arm64 macOS required');
if(process.platform==='win32'){
  const trackedOutput=path.join(source,'node_modules/.pnpm/@vscode+windows-process-tree@0.8.0/node_modules/@vscode/windows-process-tree/build/Release/obj/windows_process_tree/windows_.00000000.tlog/link-cvtres.write.1.tlog');
  if(trackedOutput.length>=260)throw Error('Checkout path is too long for the pinned MSBuild FileTracker output ('+trackedOutput.length+' characters). Use a shorter isolated checkout near the drive root. No system-wide long-path setting is changed.');
}
const pkg=JSON.parse(fs.readFileSync(path.join(source,'package.json')));
const requiredNode=fs.readFileSync(path.join(source,'.nvmrc'),'utf8').trim();
if(process.versions.node!==requiredNode)throw Error('Build requires Node '+requiredNode+'; current '+process.versions.node);
if(pkg.packageManager!=='pnpm@12.16.0')throw Error('Unexpected package manager pin');
const pnpm=path.join(root,'.runtime/build-tools/node_modules/pnpm/bin/pnpm.mjs');
if(!fs.existsSync(pnpm))throw Error('Install isolated build tools as described in BUILD.md');
const buildEnv={...process.env,npm_config_node_gyp:path.join(root,'.runtime/build-tools/node_modules/pnpm/dist/node_modules/node-gyp/bin/node-gyp.js'),BUILD_SOURCEVERSION:JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json'))).commit};
// Upstream packaging explicitly excludes Foundry prebuilds and provisions
// dictation separately through a product feed. Mango has no dictation feed.
// Do not fetch unused ONNX binaries from NuGet during a source build.
buildEnv.FOUNDRY_LOCAL_SKIP_INSTALL='1';
// Editor-host variables can redirect a packaged Electron process to the host's
// extension-host entrypoint/profile. Build children must start independently.
for(const key of Object.keys(buildEnv))if(/^VSCODE_/i.test(key)||key.toUpperCase()==='ELECTRON_RUN_AS_NODE')delete buildEnv[key];
if(process.platform!=='win32'){
  // Linux/macOS lifecycle scripts also invoke node-gyp by name. Use the same
  // bundled version as npm_config_node_gyp, without a global installation.
  const bin=path.join(root,'.runtime/build-tools/bin');
  fs.mkdirSync(bin,{recursive:true});
  const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
  fs.writeFileSync(path.join(bin,'node-gyp'),'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(buildEnv.npm_config_node_gyp)+' "$@"\n',{mode:0o755});
  buildEnv.PATH=bin+path.delimiter+(buildEnv.PATH||'');
}
if(process.platform==='win32'){
  // Some native dependencies invoke node-gyp by name rather than honoring
  // npm_config_node_gyp. Expose the same pinned bundled tool in the local PATH.
  const bin=path.join(root,'.runtime/build-tools/bin');
  fs.mkdirSync(bin,{recursive:true});
  fs.writeFileSync(path.join(bin,'node-gyp.cmd'),'@"'+process.execPath+'" "%~dp0..\\node_modules\\pnpm\\dist\\node_modules\\node-gyp\\bin\\node-gyp.js" %*\r\n');
  const pathKey=Object.keys(buildEnv).find(key=>key.toLowerCase()==='path')||'Path';
  buildEnv[pathKey]=bin+path.delimiter+(buildEnv[pathKey]||'');
  const sdkBin=path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','Windows Kits/10/bin');
  const sdkTools=fs.existsSync(sdkBin)?fs.readdirSync(sdkBin).filter(name=>/^\d+\.\d+\.\d+\.\d+$/.test(name)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})).map(name=>path.join(sdkBin,name,'x64')).find(dir=>fs.existsSync(path.join(dir,'signtool.exe'))):null;
  if(!sdkTools)throw Error('Windows SDK x64 signtool.exe is required by upstream package resource preparation');
  buildEnv[pathKey]=sdkTools+path.delimiter+buildEnv[pathKey];
  console.log('Using Windows SDK package tools at '+sdkTools);
  const vswhere=path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','Microsoft Visual Studio/Installer/vswhere.exe');
  if(fs.existsSync(vswhere)){
    const found=cp.spawnSync(vswhere,['-latest','-products','*','-requires','Microsoft.VisualStudio.Component.VC.Tools.x86.x64','-format','json'],{encoding:'utf8'});
    if(found.status!==0)throw Error('Visual Studio discovery failed: '+found.stderr);
    const installation=JSON.parse(found.stdout.replace(/^\uFEFF/,''))[0];
    if(installation){
      const major=Number(installation.installationVersion.split('.')[0]);
      const year={18:'2026',17:'2022',16:'2019'}[major];
      if(year&&!buildEnv['vs'+year+'_install'])buildEnv['vs'+year+'_install']=installation.installationPath;
      console.log('Detected Visual Studio '+installation.installationVersion+' at '+installation.installationPath);
    }
  }
  if(!buildEnv.npm_config_python&&!buildEnv.PYTHON){
    const pythonRoot=path.join(process.env.LOCALAPPDATA||'','Programs/Python');
    if(fs.existsSync(pythonRoot)){
      const candidates=fs.readdirSync(pythonRoot).filter(name=>/^Python3\d+$/.test(name)).sort().reverse().map(name=>path.join(pythonRoot,name,'python.exe'));
      const python=candidates.find(file=>fs.existsSync(file));
      if(python)buildEnv.npm_config_python=python;
    }
  }
}
function run(args,env=buildEnv){
  const result=cp.spawnSync(process.execPath,[pnpm,...args],{cwd:source,stdio:'inherit',env});
  if(result.status!==0)throw result.error||Error('pnpm '+args[0]+' failed: '+(result.signal||result.status));
}
if(signConfig.enabled)signing.invoke('Validate',undefined,undefined,buildEnv);
const identity=cp.spawnSync(process.execPath,[path.join(root,'scripts/build-brand.cjs'),source,'--product-only'],{stdio:'inherit',env:buildEnv});if(identity.status!==0)process.exit(identity.status||1);
// Refresh advisory data before installation/build. Registry failures fail closed.
require('./security-audit.cjs').run(root);
if(process.platform==='win32')require('./build-ripgrep.cjs').prepare(source);
if(process.platform==='linux')require('./build-ripgrep-linux.cjs').prepare(source);
if(process.platform==='darwin'){
  const rg=require('./build-ripgrep-macos.cjs');
  rg.withCache(temp=>run(['install','--frozen-lockfile'],{...buildEnv,TMPDIR:temp}));
  rg.validate(source);
}else run(['install','--frozen-lockfile']);
require('./check-installer-localization.cjs').check(source);
// This upstream uses ripgrep-universal for editor search; legacy ripgrep is transitive.
if(process.platform==='win32')require('./build-ripgrep.cjs').validate(path.join(source,'node_modules/@vscode/ripgrep-universal/bin/win32-x64/rg.exe'));
if(process.platform==='linux')require('./build-ripgrep-linux.cjs').validate(path.join(source,'node_modules/@vscode/ripgrep-universal/bin/linux-x64/rg'));
const brand=cp.spawnSync(process.execPath,[path.join(root,'scripts/build-brand.cjs'),source],{stdio:'inherit',env:buildEnv});if(brand.status!==0)process.exit(brand.status||1);
const icons=cp.spawnSync(process.execPath,[path.join(root,'scripts/build-icons.cjs'),source],{stdio:'inherit',env:buildEnv});if(icons.status!==0)process.exit(icons.status||1);
run(['run','gulp','vscode-'+target]);
if (process.platform === 'win32') {
  require('./build-ru-pack.cjs').installRussianPack(path.join(root, 'vendor', 'VSCode-'+target, 'resources', 'app'));
}
// Reject unwanted integrations in loose files and ASAR before producing any installer.
const componentReport='package-components-'+JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version+'-current.json';
const componentCheck=cp.spawnSync(process.execPath,[path.join(root,'scripts/check-package-components.cjs'),'--app',path.join(root,'vendor','VSCode-'+target),'--out',path.join(root,'evidence',componentReport)],{stdio:'inherit',env:buildEnv});
if(componentCheck.status!==0)process.exit(componentCheck.status||1);
if(process.platform==='win32'){
  run(['run','gulp','vscode-win32-x64-inno-updater']);
  if(signConfig.enabled)signing.invoke('Sign',path.join(root,'vendor','VSCode-'+target),undefined,buildEnv);
  run(['run','gulp','vscode-win32-x64-user-setup']);
}
if(process.platform==='linux'){run(['run','gulp','vscode-linux-x64-prepare-deb']);run(['run','gulp','vscode-linux-x64-build-deb']);}
const pack=cp.spawnSync(process.execPath,[path.join(root,'scripts/build-package.cjs')],{stdio:'inherit',env:buildEnv});if(pack.status!==0)process.exit(pack.status||1);
console.log(signConfig.enabled?'Windows packages signed and verified. User installation remains a separate step.':'Native unsigned packages created. Native acceptance, update and signing remain separate requirements.');

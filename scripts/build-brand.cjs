'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const source=path.resolve(process.argv[2]||path.join(root,'vendor/code-oss'));
if(!source.startsWith(path.join(root,'vendor')+path.sep))throw Error('Source must be an isolated vendor checkout');
const upstream=JSON.parse(fs.readFileSync(path.join(root,'upstream.lock.json')));
const manifest=JSON.parse(fs.readFileSync(path.join(source,'package.json')));
if(manifest.version!==upstream.version)throw Error('Wrong Code-OSS version');
require('./build-patches.cjs').applyPatches(source);
const product={nameShort:'Mango IDE',nameLong:'Mango IDE',applicationName:'mango-ide',
 dataFolderName:'.mango-ide',sharedDataFolderName:'.mango-ide-shared',win32MutexName:'mango-ide',
 licenseName:'MIT',licenseFileName:'LICENSE.txt',licenseUrl:'https://github.com/microsoft/vscode/blob/'+upstream.commit+'/LICENSE.txt',
 serverApplicationName:'mango-ide-server',serverDataFolderName:'.mango-ide-server',tunnelApplicationName:'mango-ide-tunnel',
 win32DirName:'Mango IDE',win32NameVersion:'Mango IDE',win32RegValueName:'MangoIDE',
 win32x64AppId:'{{64ED57D9-22F4-4CC0-875A-43A65EC8B992}',win32x64UserAppId:'{{618DE8DB-161D-4AF9-89AD-5080FBD40F41}',
 win32arm64AppId:'{{3AB727B1-1615-44AF-8A35-83D5D759AA65}',win32arm64UserAppId:'{{68E7F7D8-8F5D-4D17-B6E9-7C926CD74002}',
 win32AppUserModelId:'Mango.IDE',win32ShellNameShort:'Mango IDE',
 win32TunnelServiceMutex:'mango-ide-tunnelservice',win32TunnelMutex:'mango-ide-tunnel',
 darwinBundleIdentifier:'dev.mango.ide',darwinProfileUUID:'689091C6-D77F-41D6-A83D-C7865DB621F2',
 darwinProfilePayloadUUID:'7750B2B2-1474-41B3-B96F-33F378ACF6AE',
 linuxDesktopName:'dev.mango.ide',linuxIconName:'mango-ide',urlProtocol:'mango-ide',
 // Standard Extensions view. Mango's curated integrations still use pinned VSIX hashes.
 extensionsGallery:{
   serviceUrl:'https://open-vsx.org/vscode/gallery',
   itemUrl:'https://open-vsx.org/vscode/item',
   latestUrlTemplate:'https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest',
   controlUrl:'https://raw.githubusercontent.com/EclipseFdn/publish-extensions/refs/heads/master/extension-control/extensions.json'
 },
 extensionEnabledApiProposals:{
   'jeanp413.open-remote-ssh':['resolvers','contribViewsRemote'],
   'openai.chatgpt':['chatSessionsProvider','languageModelProxy']
 },
 nodejsArtifactFeed:'',electronArtifactFeed:'',builtInExtensions:[],builtInExtensionsEnabledWithAutoUpdates:[],
 // Upstream stable installers include Microsoft's Explorer AppX payloads.
 // Our unsigned pilot uses dev packaging until Mango-owned shell packages exist.
 enableTelemetry:false,enableCrashReporter:false,quality:'dev',mangoVersion:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version};
// Use upstream's ordinary OSS configuration on Linux and macOS. Without quality, upstream
// omits optional pre-generated Node compile caches; runtime sandbox stays on.
// Windows retains dev quality to avoid Microsoft's Explorer AppX payloads.
if(process.platform==='linux'||process.platform==='darwin')delete product.quality;
fs.writeFileSync(path.join(source,'product.json'),JSON.stringify(product,null,2)+'\n');
if(process.argv.includes('--product-only')){console.log('Applied Mango product identity');process.exit(0);}
const target=path.join(source,'extensions/mango');
if(fs.existsSync(target)){
 if(fs.lstatSync(target).isSymbolicLink()||!fs.realpathSync(target).startsWith(fs.realpathSync(source)+path.sep))throw Error('Unsafe extension staging path');
 fs.rmSync(target,{recursive:true});
}
fs.cpSync(path.join(root,'extensions/mango'),target,{recursive:true});
fs.copyFileSync(path.join(root,'LICENSE'),path.join(target,'LICENSE.txt'));
const tests=path.join(target,'test');if(fs.existsSync(tests))fs.rmSync(tests,{recursive:true});
fs.mkdirSync(path.join(target,'core'),{recursive:true});
for(const file of fs.readdirSync(path.join(root,'packages/core')))if(file.endsWith('.cjs'))fs.copyFileSync(path.join(root,'packages/core',file),path.join(target,'core',file));
// SDK evaluation dependencies are deliberately not distributed (see security assessment).
for(const file of ['package.json','package-lock.json'])fs.copyFileSync(path.join(root,'packages/core',file),path.join(target,'core',file));
const copied=JSON.parse(fs.readFileSync(path.join(target,'package.json'),'utf8').replace(/^\uFEFF/,''));
fs.writeFileSync(path.join(target,'package.json'),JSON.stringify(copied,null,2)+'\n');
console.log('Applied Mango product identity and copied built-in extension. Binary icons are a separate required branding step.');

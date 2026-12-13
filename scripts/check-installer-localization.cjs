'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=path.resolve(__dirname,'../vendor/code-oss'),directory=path.join(source,'build/win32/i18n');
const parse=file=>new Map(fs.readFileSync(file,'utf8').split(/\r?\n/).filter(line=>/^[A-Za-z]\w*=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]));
const english=parse(path.join(directory,'messages.en.isl'));
assert(![...english.keys()].some(key=>key.startsWith('CopilotCli')),'Mango must not emit unused Copilot installer messages');
const defaultKeys=new Set(['FinishedLabel','ConfirmUninstall','AdditionalIcons','CreateDesktopIcon','CreateQuickLaunchIcon']);
let count=0;
for(const file of fs.readdirSync(directory).filter(file=>/^messages\..*\.isl$/.test(file))){
 const messages=parse(path.join(directory,file));
 for(const [key,value] of english){
  if(defaultKeys.has(key))continue; // Provided by the corresponding Inno Setup base-language file.
  assert(messages.has(key),file+': missing '+key);
  assert.deepEqual((messages.get(key).match(/%\d+/g)||[]).sort(),(value.match(/%\d+/g)||[]).sort(),file+': placeholder mismatch '+key);
 }
 assert(![...messages.values()].some(value=>value.includes('Visual Studio Code')),file+': stale product name');count++;
}
assert.equal(count,13);console.log('PASS: 13 installer language files, active keys and placeholders; unused Copilot strings excluded.');

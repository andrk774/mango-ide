'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {register,resolveShell,shellOptions,directory} = require('../git-bash');
const {Workbench} = require('../workbench');

const win = path.win32;
const installed = (...files) => async file => files.includes(file);

test('Windows locates Git for Windows without starting git-bash.exe or WSL',async()=>{
  for(const [root,env] of [
    ['C:/Program Files/Git',{ProgramFiles:'C:/Program Files'}],
    ['D:/Пользователь/Programs/Git',{LOCALAPPDATA:'D:/Пользователь'}],
    ['C:/Users/test/scoop/apps/git/current',{USERPROFILE:'C:/Users/test'}],
    ['E:/My Git',{Path:'C:/Windows/System32;"E:/My Git/cmd"'}],
    ['D:/dev/PortableGit',{PATH:'D:/dev/PortableGit/mingw64/bin'}]
  ]){
    const shell=win.join(root,'bin/bash.exe');
    const git=win.join(root,'cmd/git.exe');
    assert.equal(await resolveShell('','win32',env,installed(shell,git)),shell);
    const cwd='E:\\Файлы & исходники\\one';
    const options=shellOptions(shell,cwd,'win32');
    assert.equal(options.cwd,cwd);
    assert.equal(options.shellPath,shell);
    assert.deepEqual(options.shellArgs,['--login','-i']);
    assert.equal(options.env.CHERE_INVOKING,'1');
  }
  await assert.rejects(resolveShell('','win32',{PATH:'C:/Windows/System32'},async()=>true),/Git Bash не найден/);
});

test('Windows accepts an explicit portable Git path, refuses invalid or relative paths',async()=>{
  const shell=win.normalize('F:/Portable Git/usr/bin/bash.exe');
  const has=installed(shell,win.normalize('F:/Portable Git/cmd/git.exe'));
  assert.equal(await resolveShell(shell,'win32',{},has),shell);
  for(const file of ['bin/bash.exe','C:/Git/git-bash.exe','C:/Windows/System32/bash.exe','C:/missing/bash.exe']){
    await assert.rejects(resolveShell(file,'win32',{},has));
  }
  await assert.rejects(resolveShell('','win32',{ProgramFiles:'C:/Apps'},installed(win.normalize('C:/Apps/Git/bin/bash.exe'))));
});

test('Linux and macOS start an interactive shell without a command string',async()=>{
  for(const platform of ['linux','darwin']){
    const shell=await resolveShell('',platform,{},installed('/bin/bash'));
    const options=shellOptions(shell,'/tmp/a & b',platform);
    assert.equal(options.cwd,'/tmp/a & b');
    assert.deepEqual(options.shellArgs,['-i']);
    assert.equal(await resolveShell('/opt/git/bin/bash',platform,{},installed('/opt/git/bin/bash')),'/opt/git/bin/bash');
    await assert.rejects(resolveShell('./bash',platform,{},async()=>true));
  }
});

function mock(){
  const results={terminals:[],sent:[],shown:0};
  const folder=name=>({uri:{scheme:'file',fsPath:path.resolve(name)}});
  const folders=[folder('one'),folder('two')];
  const v={
    FileType:{Directory:2},TerminalProfile:class{constructor(options){this.options=options;}},
    workspace:{
      isTrusted:true,workspaceFolders:folders,getWorkspaceFolder:()=>folders[1],
      fs:{stat:async uri=>({type:uri.directory?2:1})},
      getConfiguration:()=>({inspect:()=>({workspaceValue:'./evil/bash'})})
    },
    window:{
      registerTerminalProfileProvider:(id,p)=>{results.profile=p;results.id=id;return {dispose(){}};},
      showWorkspaceFolderPick:async()=>folders[0],
      showQuickPick:async items=>items.find(item=>item.description==='git push'),
      createTerminal:opts=>{
        results.terminals.push(opts);
        return {show(){results.shown++;},sendText(...params){results.sent.push(params);}};
      },
      showErrorMessage:assert.fail
    }
  };
  return {v,results,folders,handlers:register(v,{subscriptions:[]})};
}

test('folder, file, multi-root active editor, cancellation and non-local schemes',async()=>{
  const {v,folders}=mock();
  const dir=path.resolve('Пример проекта & (2)');
  assert.equal(await directory(v,{scheme:'file',fsPath:dir,directory:true}),dir);
  assert.equal(await directory(v,{scheme:'file',fsPath:path.join(dir,'read me.txt')}),dir);
  assert.equal(await directory(v),folders[0].uri.fsPath);
  v.window.showWorkspaceFolderPick=async()=>undefined;
  assert.equal(await directory(v),undefined);
  v.window.activeTextEditor={document:{uri:folders[1].uri}};
  assert.equal(await directory(v),folders[1].uri.fsPath);
  await assert.rejects(directory(v,{scheme:'https'}),/локальные/);
});

test('quick commands only prefill a new terminal, respect cancellation and trust', {skip:process.platform==='win32'},async()=>{
  const {v,results,handlers}=mock();
  await handlers.gitBash();
  await handlers.gitBashCommands();
  assert.equal(results.shown,2);
  assert.deepEqual(results.sent,[['git push',false]]);
  assert.equal(results.id,'mango.gitBash');
  assert.equal((await results.profile.provideTerminalProfile({})).options.cwd,path.resolve('one'));
  assert.equal(await results.profile.provideTerminalProfile({isCancellationRequested:true}),undefined);
  v.window.showQuickPick=async items=>{
    assert(items.every(item=>/^git [^\r\n]+$/.test(item.description)));
    assert(items.some(item=>item.description==='git pull --ff-only'));
    return undefined;
  };
  await handlers.gitBashCommands();
  v.window.showQuickPick=async items=>{v.workspace.isTrusted=false;return items[0];};
  await handlers.gitBashCommands();
  await assert.rejects(handlers.gitBash(),/доверенный/);
  assert.equal(await results.profile.provideTerminalProfile({}),undefined);
  assert.equal(results.terminals.length,2);
});

test('commands, editor, explorer, profile, shortcut and workbench are connected',async()=>{
  const {contributes:c}=require('../package.json');
  const panel=fs.readFileSync(path.join(__dirname,'../media/workbench.html'),'utf8');
  const calls=[];
  const w=new Workbench({commands:{executeCommand:id=>calls.push(id)}},{},{});
  for(const id of ['gitBash','gitBashCommands']){
    const command='mango.tools.'+id;
    assert(c.commands.some(item=>item.command===command));
    assert(c.menus['mango.developerMenu'].some(item=>item.command===command));
    assert(panel.includes('data-dev="'+id+'"'));
    await w.dispatch({action:'developer',id});
    assert.equal(calls.at(-1),command);
  }
  assert.equal(c.configuration.properties['mango.gitBashPath'].scope,'machine');
  assert(c.menus['explorer/context'].some(item=>item.command==='mango.tools.gitBash'));
  assert(c.keybindings.some(item=>item.command==='mango.tools.gitBash'&&item.when.includes('!terminalFocus')));
  assert(c.terminal.profiles.some(item=>item.id==='mango.gitBash'));
});

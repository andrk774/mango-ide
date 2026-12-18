'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const profileId = 'mango.gitBash';
const snippets = [
  ['Состояние и текущая ветка', 'git status --short --branch'],
  ['Изменения в файлах', 'git diff'],
  ['Изменения для коммита', 'git diff --cached'],
  ['История с графом веток', 'git log --oneline --graph --decorate --all -30'],
  ['Последний коммит', 'git show --stat HEAD'],
  ['Локальные и удалённые ветки', 'git branch -avv'],
  ['Переключить ветку', 'git switch '],
  ['Создать ветку', 'git switch -c '],
  ['Выбрать изменения для коммита', 'git add -p'],
  ['Создать коммит', 'git commit'],
  ['Обновить сведения об удалённых ветках', 'git fetch'],
  ['Получить изменения без слияния веток', 'git pull --ff-only'],
  ['Отправить коммиты', 'git push'],
  ['Список отложенных изменений', 'git stash list'],
  ['Клонировать репозиторий', 'git clone '],
  ['Создать репозиторий в этой папке', 'git init']
].map(([label,description]) => ({label,description}));

async function executable(file) {
  try {
    await fs.access(file, fs.constants.X_OK);
    return (await fs.stat(file)).isFile();
  } catch { return false; }
}

function windowsRoots(env) {
  const p = path.win32, roots = new Set();
  const add = (base,...parts) => {
    if (base && /^[a-z]:[\\/]/i.test(base)) roots.add(p.join(base,...parts));
  };
  for (const key of ['ProgramW6432','ProgramFiles','ProgramFiles(x86)']) add(env[key],'Git');
  add(env.LOCALAPPDATA,'Programs','Git');
  for (const app of ['git','git-with-openssh']) add(env.USERPROFILE,'scoop','apps',app,'current');
  for (const entry of (env.PATH || env.Path || '').split(';')) {
    const dir = p.normalize(entry.replace(/^"(.*)"$/,'$1'));
    if (!/^(cmd|bin)$/i.test(p.basename(dir))) continue;
    let root = p.dirname(dir);
    if (/^(usr|mingw32|mingw64)$/i.test(p.basename(root))) root = p.dirname(root);
    add(root);
  }
  return [...roots];
}

async function resolveShell(setting,platform=process.platform,env=process.env,exists=executable) {
  const windows = platform === 'win32';
  const p = windows ? path.win32 : path.posix;
  if (setting) {
    const valid = windows ? /^[a-z]:[\\/]/i.test(setting) && p.basename(setting).toLowerCase()==='bash.exe'
      : p.isAbsolute(setting) && p.basename(setting)==='bash';
    if (!valid || /[\r\n\0]/.test(setting) || !(await exists(setting)))
      throw Error('Проверьте путь к исполняемому файлу Bash в настройке mango.gitBashPath.');
    if (!windows) return setting;
  }
  if (!windows) {
    for (const bash of ['/bin/bash','/usr/bin/bash','/opt/homebrew/bin/bash','/usr/local/bin/bash'])
      if (await exists(bash)) return bash;
    throw Error('Bash не найден. Установите Bash и Git или укажите путь к Bash.');
  }
  // Use Git for Windows' terminal shell. git-bash.exe opens a separate window;
  // Windows System32/bash.exe belongs to WSL.
  const roots = setting ? [p.resolve(p.dirname(setting), /[\\/]usr[\\/]bin[\\/]bash\.exe$/i.test(setting) ? '../..' : '..')]
    : windowsRoots(env);
  for (const root of roots) {
    if (!await exists(p.join(root,'cmd','git.exe')) && !await exists(p.join(root,'bin','git.exe'))) continue;
    for (const file of setting ? [setting] : [p.join(root,'bin','bash.exe'),p.join(root,'usr','bin','bash.exe')])
      if (await exists(file)) return file;
  }
  throw Error('Git Bash не найден. Установите Git for Windows или укажите путь к Git\\bin\\bash.exe.');
}

async function directory(v,uri) {
  if (uri) {
    if (uri.scheme !== 'file') throw Error('Git Bash поддерживает локальные файлы и папки.');
    const stat = await v.workspace.fs.stat(uri);
    return stat.type & v.FileType.Directory ? uri.fsPath : path.dirname(uri.fsPath);
  }
  const folders = v.workspace.workspaceFolders || [];
  if (!folders.length) return os.homedir();
  const active = v.window.activeTextEditor?.document.uri;
  const folder = (active && v.workspace.getWorkspaceFolder(active)) ||
    (folders.length === 1 ? folders[0] : await v.window.showWorkspaceFolderPick({placeHolder:'В какой папке открыть Git Bash?'}));
  if (!folder) return;
  if (folder.uri.scheme !== 'file') throw Error('Откройте локальную папку для запуска Git Bash.');
  return folder.uri.fsPath;
}

function shellOptions(file,cwd,platform=process.platform) {
  const windows = platform === 'win32';
  return {
    name:windows ? 'Git Bash' : 'Bash · Git', cwd, shellPath:file,
    shellArgs:windows ? ['--login','-i'] : ['-i'],
    ...(windows ? {env:{CHERE_INVOKING:'1'}} : {})
  };
}

function register(v,ctx) {
  async function options(uri) {
    if (!v.workspace.isTrusted) throw Error('Для запуска терминала нужен доверенный проект.');
    const cwd = await directory(v,uri);
    if (!cwd) return;
    // A project must never select a shell binary through .vscode/settings.json.
    const setting = v.workspace.getConfiguration('mango').inspect('gitBashPath')?.globalValue;
    try {
      const file = await resolveShell(setting);
      return shellOptions(file,cwd);
    } catch (error) {
      const configure = 'Настроить путь';
      if (await v.window.showErrorMessage(error.message,configure)===configure)
        await v.commands.executeCommand('workbench.action.openSettings','mango.gitBashPath');
    }
  }

  async function open(uri,choose) {
    const opts = await options(uri);
    if (!opts) return;
    const item = choose && await v.window.showQuickPick(snippets,{
      title:'Git Bash · вставить команду',matchOnDescription:true,
      placeHolder:'Проверьте команду в терминале и нажмите Enter для запуска'
    });
    if ((choose && !item) || !v.workspace.isTrusted) return;
    const terminal = v.window.createTerminal(opts);
    terminal.show();
    // Always start a new shell. Do not inject text into another running process.
    if (item) terminal.sendText(item.description,false);
  }

  ctx.subscriptions.push(v.window.registerTerminalProfileProvider(profileId,{
    async provideTerminalProfile(token) {
      if (token.isCancellationRequested || !v.workspace.isTrusted) return;
      const opts = await options();
      if (opts && !token.isCancellationRequested && v.workspace.isTrusted) return new v.TerminalProfile(opts);
    }
  }));
  return {gitBash:uri=>open(uri,false),gitBashCommands:uri=>open(uri,true)};
}

module.exports = {register,resolveShell,directory,shellOptions};

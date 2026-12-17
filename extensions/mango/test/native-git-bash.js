'use strict';
// Run only in a disposable, empty repository, using --extensionTestsPath.
const v = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

exports.run = async function() {
  const root = v.workspace.workspaceFolders[0].uri.fsPath;
  assert.equal(await fs.readFile(path.join(root,'mango-test-workspace.txt'),'utf8'),'disposable\n');
  const dir = await fs.mkdtemp(path.join(root,'Папка git & bash '));
  const file = path.join(dir,'hello world.txt');
  await fs.writeFile(file,'test');
  const before = new Set(v.window.terminals);
  await v.commands.executeCommand('mango.tools.gitBash',v.Uri.file(file));
  const terminal = v.window.terminals.find(item => !before.has(item) && /Bash/.test(item.name));
  assert(terminal,'No Bash terminal appeared');
  try {
    assert.equal(terminal.creationOptions.cwd,dir);
    assert.match(terminal.creationOptions.shellPath,/bash(\.exe)?$/i);
    assert(await terminal.processId);
    terminal.sendText('git rev-parse --is-inside-work-tree > .mango-bash-result && git --version >> .mango-bash-result');
    for (let i=0;i<100;i++) {
      const result=await fs.readFile(path.join(dir,'.mango-bash-result'),'utf8').catch(()=>'');
      if (/^true\r?\ngit version /.test(result)) {
        console.log('PASS: integrated Bash, Git, selected file directory, Unicode and spaces');
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,120));
    }
    assert.fail('Bash did not run Git in the selected directory');
  } finally {terminal.dispose();}
};

'use strict';
// Fresh, empty editor workspace, no model requests or authentication actions.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
const result = {};
function save() {
  fs.writeFileSync(path.join(root,'assistant-results.json'), JSON.stringify(result,null,2));
}
async function deadline(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_,reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 25000);
    })]);
  } finally { clearTimeout(timer); }
}
exports.run = async () => {
  const cases = [
    ['anthropic.claude-code','claude-vscode.sidebar.open'],
    ['openai.chatgpt','chatgpt.openSidebar'],
    ['saoudrizwan.claude-dev','claude-dev.SidebarProvider.focus']
  ];
  for (const [id, command] of cases) {
    const item = result[id] = {status:'not installed'};
    const ext = vscode.extensions.getExtension(id);
    save();
    if (!ext) continue;
    item.version = ext.packageJSON.version;
    try {
      item.status = 'activation failed';
      await deadline(ext.activate());
      if (!ext.isActive) continue;
      item.active = true;
      item.status = 'panel command missing';
      if (!(await vscode.commands.getCommands()).includes(command)) continue;
      item.status = 'panel command failed';
      await deadline(vscode.commands.executeCommand(command));
      item.status = 'command completed';
    } catch (e) {
      item.timeout = e.message === 'timeout';
      item.errorType = String(e.name).slice(0,60);
    } finally { save(); }
  }
};

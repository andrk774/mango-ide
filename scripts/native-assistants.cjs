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
async function deadline(promise, ms = 25000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_,reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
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
    const item = result[id] = {status:'extension lookup failed'};
    try {
      const ext = vscode.extensions.getExtension(id);
      if (!ext) { item.status = 'not installed'; continue; }
      item.version = ext.packageJSON.version;
      for (const [field, missing] of [['extensionDependencies','missingDependencies'], ['extensionPack','missingPackMembers']]) {
        const ids = ext.packageJSON[field];
        if (Array.isArray(ids)) item[missing] = ids.filter(key => !vscode.extensions.getExtension(key));
      }
      item.status = 'activating';
      save();
      item.status = 'activation failed';
      await deadline(ext.activate());
      if (!ext.isActive) continue;
      item.active = true;
      item.status = 'checking commands';
      save();
      if (!(await deadline(vscode.commands.getCommands(), 5000)).includes(command)) {
        item.status = 'panel command missing';
        continue;
      }
      item.status = 'executing panel command';
      save();
      item.status = 'panel command failed';
      await deadline(vscode.commands.executeCommand(command));
      item.status = 'command completed';
    } catch (e) {
      if (item.status === 'checking commands') item.status = 'command lookup failed';
      item.timeout = e?.message === 'timeout';
      item.errorType = String(e?.name || 'UnknownError').slice(0,60);
    } finally { save(); }
  }
};

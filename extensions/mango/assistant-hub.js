'use strict';
const CLINE_ID='saoudrizwan.claude-dev';
async function open(v){
  const choice=await v.window.showQuickPick(['Команда ИИ · Mango 11','Mango · встроенный помощник','Artex · помощник по коду','Codex · ревью кода','Cline · отдельное расширение'],{title:'Выбор помощника'});if(!choice)return;
  if(choice.startsWith('Команда'))return v.commands.executeCommand('mango.team11');
  if(choice.startsWith('Mango'))return v.commands.executeCommand('mango.open');
  if(choice.startsWith('Artex'))return v.commands.executeCommand('mango.artex');
  if(choice.startsWith('Codex'))return v.commands.executeCommand('mango.codexReview');
  return cline(v);
}
async function cline(v){
  const extension=v.extensions.getExtension(CLINE_ID);
  if(extension){await extension.activate();return v.commands.executeCommand('claude-dev.SidebarProvider.focus');}
  const next=await v.window.showInformationMessage('Cline пока не установлен. Это отдельный помощник со своими настройками, ключами, разрешениями и расходами.','Открыть официальные выпуски','Установить выбранный VSIX');
  if(next==='Открыть официальные выпуски')return v.env.openExternal(v.Uri.parse('https://github.com/cline/cline/releases'));
  if(next==='Установить выбранный VSIX'){
    const files=await v.window.showOpenDialog({canSelectMany:false,filters:{'VS Code Extension':['vsix']},title:'Выберите официальный VSIX Cline'});if(!files?.[0])return;
    await v.commands.executeCommand('workbench.extensions.installExtension',files[0]);
    const installed=v.extensions.getExtension(CLINE_ID);if(!installed)throw Error('Установка Cline пока не подтверждена. Проверьте расширения и необходимость перезапуска.');
    await installed.activate();await v.commands.executeCommand('claude-dev.SidebarProvider.focus');
  }
}
module.exports={open,cline,CLINE_ID};

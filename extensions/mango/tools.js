'use strict';
const {create}=require('./tool-view');
function register(v,ctx,assistant) {
  const fail=e=>v.window.showErrorMessage(assistant.clean(e.message).slice(0,400));
  const view=create(v,ctx,fail);
  const commands={};
  for(const file of ['./data-view','./operations','./git-bash','./catalog','./inline','./ai-center','./ui-studio','./ui-builder','./project-review','./hex-view']){
    Object.assign(commands,require(file).register(v,ctx,view,assistant));
  }
  for(const [name,action] of Object.entries(commands)){
    ctx.subscriptions.push(v.commands.registerCommand('mango.tools.'+name,async uri=>{
      if(!v.workspace.isTrusted)return fail(Error('Требуется доверенная рабочая область'));
      try{if(['hex','gitBash','gitBashCommands'].includes(name))await action(uri);else await action();}catch(e){return fail(e);}
    }));
  }
}
module.exports={register};

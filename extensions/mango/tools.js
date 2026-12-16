'use strict';
const {create}=require('./tool-view');
function register(v,ctx,assistant) {
  const fail=e=>v.window.showErrorMessage(assistant.clean(e.message).slice(0,400));
  const view=create(v,ctx,fail);
  const commands={};
  for(const file of ['./data-view','./operations','./catalog','./inline','./ai-center']){
    Object.assign(commands,require(file).register(v,ctx,view,assistant));
  }
  for(const [name,action] of Object.entries(commands)){
    ctx.subscriptions.push(v.commands.registerCommand('mango.tools.'+name,async()=>{
      if(!v.workspace.isTrusted)return fail(Error('Требуется доверенная рабочая область'));
      try{await action();}catch(e){return fail(e);}
    }));
  }
}
module.exports={register};

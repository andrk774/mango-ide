'use strict';
// Inline, nonce-protected bootstrap remains available if panel.js fails to load.
function bootstrap(){
  const api=acquireVsCodeApi();let taskId='ui',failed=false;
  const error=document.getElementById('panel-error'),retry=document.getElementById('panel-retry');
  const send=type=>api.postMessage({version:1,taskId,requestId:crypto.randomUUID(),type});
  function fail(){
    if(failed)return;failed=true;error.hidden=false;
    document.getElementById('state').textContent='Панель не загрузилась. Повторите загрузку.';
    for(const id of ['send','configure','mode','undo','clear'])document.getElementById(id).disabled=true;
    // A broken panel must not leave an invisible agent running. Stop never retries.
    send('stop');
  }
  const timeout=setTimeout(fail,5000);
  window.addEventListener('error',fail,true);
  window.addEventListener('unhandledrejection',fail);
  window.addEventListener('message',event=>{const m=event.data;if(m?.version===1&&m.type==='state'&&typeof m.data?.taskId==='string')taskId=m.data.taskId;});
  retry.addEventListener('click',()=>send('reload'));
  window.mangoBoot={api,ready(){clearTimeout(timeout);if(!failed)error.hidden=true;}};
}
module.exports={bootScript:'('+bootstrap.toString()+')();'};

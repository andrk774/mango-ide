'use strict';
const crypto=require('node:crypto');
const escape=value=>String(value).replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const labels={refresh:'Обновить',sql:'Редактор SQL',execute:'Выполнить запрос',filter:'Фильтр ключей',disconnect:'Отключить',namespace:'Сменить пространство',docs:'Документация',back:'Назад',catalog:'Расширения',installed:'Установленные'};
function create(v,context,fail){
  const panels=new Map(),listeners=new Map();
  const close=key=>panels.get(key)?.panel.dispose();
  function show(key,title,hint,actions,html,dispatch,componentStyles=""){
    let record=panels.get(key);
    if(!record){
      const panel=v.window.createWebviewPanel('mango.tools.'+key,title,key==='data'?v.ViewColumn.Beside:v.ViewColumn.Active,{enableScripts:true,localResourceRoots:[]});
      record={panel};panels.set(key,record);context.subscriptions.push(panel);
      panel.onDidDispose(()=>{panels.delete(key);listeners.get(key)?.();});
      panel.webview.onDidReceiveMessage(async m=>{
        if(record.busy||!m||m.nonce!==record.nonce||typeof m.action!=='string'||!v.workspace.isTrusted)return;
        record.busy=true;
        try{await record.dispatch(m.action,m.id);}catch(e){fail(e);}
        finally{record.busy=false;if(panels.get(key)===record)void panel.webview.postMessage({done:true});}
      });
    }
    const nonce=crypto.randomBytes(18).toString('hex');
    const {panel}=record;
    record.nonce=nonce;record.dispatch=dispatch;
    panel.title=title;
    panel.webview.html=`<!doctype html><html lang="ru"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-`+nonce+`'; script-src 'nonce-`+nonce+`';">
    <meta name="viewport" content="width=device-width,initial-scale=1"><style nonce="`+nonce+`">
    *{box-sizing:border-box}body{margin:auto;padding:24px;max-width:1550px;color:var(--vscode-foreground);font:var(--vscode-font-size,14px)/1.55 var(--vscode-font-family,system-ui);overflow-wrap:anywhere}
    b.brand{font-size:11px;text-transform:uppercase;letter-spacing:.2em;color:var(--vscode-textLink-foreground,#f1a754)}
    h1{font-size:1.65em;margin:7px 0 4px}h2{font-size:1.15em;margin:6px 0}nav,.controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px}nav{margin:20px 0}
    small,.metrics{color:var(--vscode-descriptionForeground)}.metrics{margin-bottom:12px}
    button{font:inherit;border-radius:6px;border:1px solid transparent;padding:6px 12px;background:var(--vscode-button-secondaryBackground,#394250);color:var(--vscode-button-secondaryForeground,white);cursor:pointer}
    nav button:first-child,.primary{background:var(--vscode-button-background,#b75915);color:var(--vscode-button-foreground,#fff)}
    button:hover,summary:hover{filter:brightness(1.2)}:focus-visible{outline:2px solid var(--vscode-focusBorder,#f7a940);outline-offset:2px}
    button:disabled{opacity:.6}.split{display:grid;grid-template-columns:minmax(160px,24%) minmax(0,1fr);gap:22px}aside{max-height:72vh;overflow:auto}
    .column{padding:4px 10px}.scroll{overflow:auto;max-height:72vh}table{border-collapse:separate;border-spacing:0;width:100%;text-align:left}
    td,th,summary{padding:10px;border-bottom:1px solid var(--vscode-panel-border,#7775)}td,th{max-width:460px;min-width:86px;white-space:pre-wrap;vertical-align:top}
    th{position:sticky;top:0;background:var(--vscode-editor-background,#252a32);z-index:1}tr:hover td,summary:hover{background:var(--vscode-list-hoverBackground,#7772)}
    details button{margin:10px 0}summary{cursor:pointer}pre{white-space:pre-wrap;word-break:break-word}article{padding:16px;border:1px solid var(--vscode-panel-border,#7776);border-radius:10px;min-width:0}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:12px}article p{margin:5px 0 12px}.status{margin:6px 0;min-height:1em}
    @media(max-width:680px){body{padding:14px}.split{grid-template-columns:minmax(0,1fr)}aside{max-height:35vh}button{padding:7px 9px}}
    .usage-bars progress{width:100%;min-width:65px;accent-color:var(--vscode-progressBar-background,#277ade);height:9px;display:block;margin-top:6px}
    .usage-bars caption{text-align:left;padding-block:6px;color:var(--vscode-descriptionForeground)}
    `+componentStyles+`
    </style></head><body><b class="brand">Mango IDE</b><h1>`+escape(title)+'</h1><small>'+escape(hint)+'</small><nav>'+
      actions.map(a=>'<button data-do="'+a+'">'+escape(labels[a])+'</button>').join('')+'</nav><div role="status" class="status"></div>'+html+
      `<script nonce="`+nonce+`">
      const api=acquireVsCodeApi();
      document.querySelector('.hex-pane [aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      function wait(enabled){
        for(const b of document.querySelectorAll('[data-do]'))b.disabled=enabled;
        document.querySelector('[role=status]').textContent=enabled?'Выполняется…':'';
      }
      document.addEventListener('click',e=>{
        const b=e.target.closest('[data-do]');if(!b||b.disabled)return;
        wait(true);
        api.postMessage({nonce:'`+nonce+`',action:b.dataset.do,id:b.dataset.id===undefined?null:Number(b.dataset.id)});
      });
      window.addEventListener('message',e=>{if(e.data?.done)wait(false)});
      </script></body></html>`;
    panel.reveal(panel.viewColumn,true);
  }
  return {show,close,onClose:(key,f)=>listeners.set(key,f)};
}
module.exports={create,escape};

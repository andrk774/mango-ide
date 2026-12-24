'use strict';
// Local navigation and one confirmed editor change. No file, network or terminal access.
function scan(text,term) {
  if (!term || term.length>180 || /[\u0000-\u001f]/u.test(term)) throw Error('Введите одну строку до 180 символов.');
  if (text.length>2*1024*1024) throw Error('Для подсказок откройте документ до 2 млн символов.');
  const found=[];
  for(let start=0;;) {
    const i=text.indexOf(term,start);
    if(i===-1||found.length>=500)break;
    found.push(i);
    start=i+term.length;
  }
  return found;
}
function register(v,ctx) {
  const {commands,window,workspace}=v;
  const add=d=>ctx.subscriptions.push(d);
  const cmd=(name,f)=>add(commands.registerCommand('mango.'+name,f));
  const style=window.createTextEditorDecorationType({backgroundColor:'#f59c4033',border:'1px solid #ed9839',borderRadius:'4px',overviewRulerColor:'#ed9839',overviewRulerLane:v.OverviewRulerLane.Right});
  add(style);
  let epoch=0,marked=null,timer;
  function stop(){
    epoch++;clearTimeout(timer);
    if(marked&&window.visibleTextEditors.includes(marked))marked.setDecorations(style,[]);
    marked=null;
    void commands.executeCommand('setContext','mango.artexGuiding',false);
  }
  add({dispose:()=>clearTimeout(timer)});
  add(window.onDidChangeActiveTextEditor(stop));
  add(workspace.onDidChangeTextDocument(e=>{if(e.document===window.activeTextEditor?.document)stop()}));
  cmd('screenStop',()=>{stop();window.setStatusBarMessage('Artex · остановлено',2000)});
  cmd('screenDesktop',()=>v.env.openExternal(v.Uri.parse('http://127.0.0.1:37820/agent/control-deck/artex.html')));
  cmd('screen',async()=>{
    stop();
    const ed=window.activeTextEditor;
    if(!ed||!workspace.isTrusted||!['file','untitled'].includes(ed.document.uri.scheme)){
      return window.showInformationMessage('Artex · откройте текст в доверенном проекте.');
    }
    const doc=ed.document, ver=doc.version,id=epoch;
    const fresh=()=>epoch===id&&workspace.isTrusted&&window.activeTextEditor===ed&&doc.version===ver&&!doc.isClosed;
    const options=[
      {id:'guide',label:'Покажи',description:'Подсветить совпадения в тексте'},
      {id:'plan',label:'План',description:'Предпросмотр перехода и правки'},
      {id:'background',label:'В фоне',description:'Подсчитать совпадения без перехода'},
      {id:'drive',label:'Выполни',description:'Перейти к строке или заменить одно совпадение'},
      {id:'desktop',label:'Artex на ПК',description:'Открыть локальное окно Mango 31'}
    ];
    const choice=await window.showQuickPick(options,{title:'Mango Artex · помощь в редакторе'});
    if(!choice||!fresh())return;
    if(choice.id==='desktop')return commands.executeCommand('mango.screenDesktop');
    const seed=ed.selection.isEmpty||!ed.selection.isSingleLine?'':doc.getText(ed.selection).slice(0,180);
    const q=await window.showInputBox({title:'Что найти в текущем документе?',placeHolder:'Точный текст с учётом регистра',value:seed});
    if(!q||!fresh())return;
    let hits;
    try {hits=scan(doc.getText(),q)}catch(e){return window.showWarningMessage(e.message)}
    if(!hits.length)return window.showInformationMessage('Artex · совпадений нет');
    const ranges=hits.map(i=>new v.Range(doc.positionAt(i),doc.positionAt(i+q.length)));
    const lines=ranges.map(r=>r.start.line+1);
    const count='Найдено '+hits.length+(hits.length===500?' или больше':'')+' · строки '+lines.slice(0,8).join(', ')+(hits.length>8?'…':'');
    if(choice.id==='background'){window.setStatusBarMessage('Artex · '+count,12000);return}
    if(choice.id==='plan')return window.showInformationMessage(count+'. Выберите строку, затем переход или замену. Перед правкой проверьте новый текст.');
    if(choice.id==='guide'){
      marked=ed;ed.setDecorations(style,ranges);
      void commands.executeCommand('setContext','mango.artexGuiding',true);
      window.setStatusBarMessage('Artex · '+count+' · дважды Esc для выхода',12000);
      timer=setTimeout(stop,12000);return;
    }
    const picked=await window.showQuickPick(ranges.map(r=>({range:r,label:'Строка '+(r.start.line+1)+' · столбец '+(r.start.character+1)})),{title:'Какое совпадение?'});
    if(!picked||!fresh())return;
    const r=picked.range;
    const action=await window.showQuickPick(['Перейти','Заменить одно совпадение'],{title:picked.label});
    if(!action||!fresh())return;
    if(action==='Перейти'){
      ed.selection=new v.Selection(r.start,r.end);ed.revealRange(r,v.TextEditorRevealType.InCenterIfOutsideViewport);return
    }
    const value=await window.showInputBox({title:'Новый текст · один фрагмент',value:q});
    if(!fresh()||value===undefined||value===q)return;
    if(!value||value.length>220||/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value+q))
      return window.showWarningMessage('Используйте обычный текст до 220 знаков.');
    const ok=await window.showWarningMessage('Изменить текст в редакторе?',{modal:true,detail:picked.label+'\n«'+q+'» → «'+value+'»\nСохранение зависит от настроек редактора.'},'Заменить');
    if(ok!=='Заменить'||!fresh()||doc.getText(r)!==q)return;
    const success=await ed.edit(b=>b.replace(r,value),{undoStopBefore:true,undoStopAfter:true});
    window.setStatusBarMessage(success?'Artex · одна замена. Отменить можно через Ctrl+Z.':'Artex · правка не применена',5000);
  });
}
module.exports={register,scan};

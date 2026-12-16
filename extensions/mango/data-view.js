'use strict';
const path=require('node:path');
const {connect,selectTable,local}=require('./database');
const {escape}=require('./tool-view');
const sources={sqlite:'SQLite',postgres:'PostgreSQL',mysql:'MySQL',redis:'Redis'};
async function prompt(v){
  const pick=await v.window.showQuickPick(Object.entries(sources).map(([kind,label])=>({kind,label})),{title:'Открыть данные для просмотра'});
  if(!pick)return;
  const kind=pick.kind;
  if(kind==='sqlite'){
    const files=await v.window.showOpenDialog({title:'Файл SQLite',canSelectMany:false,canSelectFolders:false,openLabel:'Открыть для чтения'});
    if(files?.[0]?.scheme==='file')return {kind,filename:files[0].fsPath};
    return;
  }
  const input=(title,value='',opts={})=>v.window.showInputBox({title:pick.label+' · '+title,value,ignoreFocusOut:true,...opts});
  const host=(await input('Адрес сервера','127.0.0.1'))?.trim();
  if(!host)return;
  const port=await input('Порт',String({postgres:5432,mysql:3306,redis:6379}[kind]),{validateInput:s=>/^\d{1,5}$/.test(s)&&Number(s)>0&&Number(s)<=65535?undefined:'Порт от 1 до 65535'});
  if(!port)return;
  const database=kind==='redis'?undefined:await input('База данных');
  if(kind!=='redis'&&!database?.trim())return;
  const user=await input('Пользователь',kind==='redis'?'default':'');
  if(user===undefined||(!user&&kind!=='redis'))return;
  const password=await input('Пароль для текущего сеанса','',{password:true,prompt:host+':'+port+' · '+(local(host)?'локальное подключение':'TLS с проверкой сертификата')});
  if(password===undefined)return;
  return {kind,host,port:Number(port),database,user,password};
}
function grid(data){
  return '<div class="metrics">'+data.rows.length+' стр. · '+data.columns.length+' ст.'+(data.truncated?' · показана часть результата':'')+'</div>'+
    '<div class="scroll"><table><thead><tr>'+data.columns.map(c=>'<th>'+escape(c)+'</th>').join('')+'</tr></thead><tbody>'+
    data.rows.map(row=>'<tr>'+row.map(val=>'<td>'+(val===null?'<i>NULL</i>':escape(val))+'</td>').join('')+'</tr>').join('')+
    '</tbody></table></div>'+(data.rows.length?'':'<p>Запрос выполнен. Строк нет.</p>');
}
function register(v,context,view){
  let connection,sqlDocument,busy=false;
  const syncEditor=()=>v.commands.executeCommand('setContext','mango.sqlActive',!!sqlDocument&&v.window.activeTextEditor?.document===sqlDocument);
  context.subscriptions.push(v.window.onDidChangeActiveTextEditor(syncEditor));
  const disconnect=async()=>{
    const old=connection;connection=undefined;sqlDocument=undefined;void syncEditor();
    if(old)await old.driver.close();
  };
  const ensure=()=>{if(!v.workspace.isTrusted)throw Error('Сначала подтвердите доверие к проекту');};
  function display(data){
    const c=connection;
    if(!c)return;
    const items=c.items.map((t,index)=>'<details><summary>'+escape([t.schema,t.name].filter(Boolean).join('.'))+'</summary>'+
      '<button data-do="preview" data-id="'+index+'">Первые 100 строк</button>'+
      t.columns.map(x=>'<div class="column">'+escape(x.name)+' <small>'+escape(x.type)+'</small></div>').join('')+'</details>').join('');
    const redis=c.kind==='redis';
    const buttons=redis?['filter','refresh','disconnect']:['sql','execute','refresh','disconnect'];
    const html=redis?grid(data):'<div class="split"><aside><strong>Таблицы и представления</strong>'+ (items||'<p>Нет доступных таблиц</p>')+'</aside>'+
      '<main>'+(data?grid(data):'<h2>Просмотр данных</h2><p>Разверните таблицу или откройте редактор SQL. Для запуска выберите команду «Выполнить запрос».</p>')+'</main></div>';
    view.show('data',c.label,'Только просмотр',buttons,html,dispatch);
  }
  async function dispatch(action,id){
    ensure();
    if(busy)throw Error('Дождитесь завершения запроса');
    busy=true;
    try{
      if(action==='connect'){
        const options=await prompt(v);
        if(!options)return;
        ensure();
        const driver=await connect(options);
        const label=sources[options.kind]+' · '+(options.filename?path.basename(options.filename):(options.database||options.host));
        try{
          const items=driver.tables?await driver.tables():[];
          const first=options.kind==='redis'?await driver.query('*'):undefined;
          ensure();await disconnect();connection={kind:options.kind,driver,items,label,pattern:'*'};display(first);
        }catch(e){await driver.close();throw e;}
        return;
      }
      if(!connection)throw Error('Сначала откройте базу данных');
      const c=connection;
      if(action==='disconnect'){await disconnect();view.close('data');return;}
      let data;
      if(c.kind==='redis'){
        if(action==='filter'){
          const next=await v.window.showInputBox({title:'Шаблон ключей Redis',value:c.pattern});
          if(next===undefined)return;
          c.pattern=next;
        }
        data=await c.driver.query(c.pattern);
      }else if(action==='refresh')c.items=await c.driver.tables();
      else if(action==='sql'){
        if(!sqlDocument||sqlDocument.isClosed)sqlDocument=await v.workspace.openTextDocument({language:'sql',content:c.items.length?selectTable(c.items[0],c.kind):'SELECT 1'});
        await v.window.showTextDocument(sqlDocument,{viewColumn:v.ViewColumn.One,preview:false});await syncEditor();return;
      }else if(action==='preview'){
        if(!Number.isInteger(id)||!c.items[id])throw Error('Обновите список таблиц');
        data=await c.driver.query(selectTable(c.items[id],c.kind));
      }else if(action==='execute'){
        const editor=v.window.visibleTextEditors.find(e=>e.document===sqlDocument);
        if(!editor)throw Error('Откройте редактор SQL этого подключения');
        const text=editor.document.getText(editor.selection.isEmpty?undefined:editor.selection);
        data=await c.driver.query(text);
      }else return;
      if(connection===c)display(data);
    }finally{busy=false;}
  }
  context.subscriptions.push({dispose:()=>void disconnect().catch(()=>{})},v.workspace.onDidChangeWorkspaceFolders(()=>{view.close('data');void disconnect().catch(()=>{});}),
    v.languages.registerCompletionItemProvider({language:'sql',scheme:'untitled'},{
      provideCompletionItems(doc){
        if(doc!==sqlDocument||!connection)return;
        const words=new Map();
        for(const item of connection.items){
          words.set(item.name,v.CompletionItemKind.Class);
          for(const col of item.columns)if(!words.has(col.name))words.set(col.name,v.CompletionItemKind.Field);
        }
        return [...words].map(([name,type])=>new v.CompletionItem(name,type));
      }
    },'.'));
  view.onClose('data',()=>void disconnect().catch(()=>{}));
  return {database:()=>dispatch('connect'),sql:()=>dispatch('execute'),disconnect:()=>dispatch('disconnect')};
}
module.exports={register,grid,prompt};

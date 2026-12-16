'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {escape}=require('./tool-view');

const width=16, pageSize=width*32;
const hex=(n,length=2)=>n.toString(16).toUpperCase().padStart(length,'0');
const offset=n=>'0x'+hex(n,8);

function parseOffset(input,size){
  const value=input.trim();
  if(!/^(?:\d+|0x[0-9a-f]+)$/i.test(value))throw Error('Введите адрес в десятичном формате или с префиксом 0x');
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n>=size)throw Error('Адрес выходит за границы файла');
  return n;
}

// Read a single page per action. No file descriptor survives a webview render.
async function readPage(file,target=0){
  const handle=await fs.open(file,'r');
  try{
    const info=await handle.stat();
    if(!info.isFile()||!Number.isSafeInteger(info.size))throw Error('Выберите обычный локальный файл');
    const size=info.size,position=Math.min(Math.max(0,size-1),target);
    const start=position-position%pageSize;
    const data=Buffer.alloc(Math.min(pageSize,size-start));
    let used=0;
    while(used<data.length){
      const {bytesRead}=await handle.read(data,used,data.length-used,start+used);
      if(!bytesRead)throw Error('Файл изменился. Обновите просмотр.');
      used+=bytesRead;
    }
    return {size,position,start,data};
  }finally{await handle.close();}
}

function render({size,position,start,data}){
  if(!size)return '<p>Файл пуст. Размер 0 байт.</p>';
  const column=Array.from({length:width},(_,i)=>'<th scope="col">'+hex(i)+'</th>').join('');
  let rows='';
  for(let i=0;i<data.length;i+=width){
    let cells='',ascii='';
    for(let j=i;j<i+width;j++){
      if(j>=data.length){cells+='<td></td>';continue;}
      const value=data[j],selected=j+start===position;
      const printable=value>=32&&value<=126?escape(String.fromCharCode(value)):'·';
      ascii+=selected?'<mark>'+printable+'</mark>':printable;
      cells+='<td><button aria-pressed="'+selected+'" aria-label="'+offset(start+j)+' · '+hex(value)+
        '" data-do="byte" data-id="'+j+'">'+hex(value)+'</button></td>';
    }
    rows+='<tr><th scope="row">'+hex(start+i,8)+'</th>'+cells+'<td class="hex-ascii">'+ascii+'</td></tr>';
  }
  const selected=data[position-start],end=start+data.length;
  const button=(action,label,disabled)=>'<button '+(disabled?'disabled':'data-do="'+action+'"')+'>'+label+'</button>';
  return '<div class="controls">'+button('prev','← Назад',start===0)+button('next','Вперёд →',end>=size)+
    button('go','К адресу',false)+'</div><p>Байты '+start+'–'+(end-1)+' · размер '+size+' байт</p>'+
    '<output>Адрес <b>'+offset(position)+'</b> · HEX '+hex(selected)+' · DEC '+selected+' · BIN '+selected.toString(2).padStart(8,'0')+'</output>'+
    '<div class="scroll hex-pane" tabindex="0"><table aria-label="Байты файла"><thead><tr><th>Адрес</th>'+column+'<th>ASCII</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}
const styles=`.hex-pane{margin-top:14px;max-height:65vh;border:1px solid var(--vscode-panel-border,#7775)}
.hex-pane table{width:max-content;font:13px/1.55 var(--vscode-editor-font-family,monospace)}
.hex-pane :is(th,td){padding:2px;min-width:0;text-align:center;white-space:pre;vertical-align:middle}
.hex-pane thead th{z-index:2;color:var(--vscode-editor-foreground,#eee)}
.hex-pane tr>th:first-child{left:0;position:sticky;padding-inline:10px}
.hex-pane tbody th{top:auto}
.hex-pane tr>td:nth-child(9){padding-right:12px}
.hex-pane button{background:transparent;font:inherit;min-width:30px;border-radius:4px;color:inherit;padding:3px}
.hex-pane button:hover{background:var(--vscode-list-hoverBackground,#7774)}
.hex-pane button[aria-pressed=true],.hex-pane mark{background:var(--vscode-button-background,#245bea);color:var(--vscode-button-foreground,white)}
.hex-pane .hex-ascii{letter-spacing:2px;text-align:left;padding-inline:14px}
`;
function register(v,ctx,view){
  let generation=0;
  view.onClose('hex',()=>generation++);
  return {hex:async uri=>{
    if(!uri){
      const selected=await v.window.showOpenDialog({title:'Просмотр двоичного файла',canSelectFiles:true,canSelectFolders:false,canSelectMany:false});
      uri=selected?.[0];
    }
    if(!uri)return;
    if(uri.scheme!=='file'||uri.authority)throw Error('Выберите локальный файл');
    const file=uri.fsPath;
    if(!(await fs.stat(file)).isFile())throw Error('Выберите обычный файл');
    const active=++generation;
    async function show(target){
      const page=await readPage(file,target);
      if(active!==generation||!v.workspace.isTrusted)return;
      const {size,start,data,position}=page;
      view.show('hex','HEX · '+path.basename(file),'Только чтение · 16 байт в строке · выберите байт для просмотра значения',
        ['refresh'],render(page),async(action,id)=>{
          if(active!==generation)return;
          if(action==='refresh')return show(position);
          if(action==='next'&&start+pageSize<size)return show(start+pageSize);
          if(action==='prev'&&start>=pageSize)return show(start-pageSize);
          if(action==='go'){
            const value=await v.window.showInputBox({title:'Перейти к байту',prompt:'Смещение от 0 до '+(size-1)+' в десятичном виде или HEX, например 0x20',
              value:offset(position),validateInput:s=>{try{parseOffset(s,size);}catch(e){return e.message;}}});
            if(value!==undefined)return show(parseOffset(value,size));
          }
          if(action==='byte'&&Number.isInteger(id)&&id>=0&&id<data.length)return show(start+id);
        },styles);
    }
    return show(0);
  }};
}
module.exports={register,parseOffset,readPage,render,pageSize};

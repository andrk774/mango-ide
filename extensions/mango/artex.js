'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {safePath}=require('./policy');

const skills=require('./skills14.js');
const catalog=require('./media/skills14.json');
const actions={
  write:{title:'Написать',instruction:'Предложи реализацию задачи в стиле проекта. Объясни принятые решения.'},
  explain:{title:'Объяснить',role:'explain',instruction:'Объясни по шагам назначение кода, входы и результат на коротком примере. Только чтение, без предложений правок.'},
  fix:{title:'Исправить',role:'fix',instruction:'Определи причину ошибки, предложи минимальную правку и способ проверить результат.'},
  refactor:{title:'Упростить',instruction:'Упрости код с сохранением поведения и публичного интерфейса. Кратко обоснуй изменения.'},
  tests:{title:'Тесты',instruction:'Предложи тесты в стиле проекта для типичных и граничных случаев. Оставь рабочий код без изменений.'}
};

// Only the host holds the document reference. The panel gets a display label and an opaque ID.
async function capture(root,editor){
  const id=randomUUID(),doc=editor?.document;
  if(!doc)return {root,view:{id,label:'Без открытого файла',scope:'Новая задача в проекте',hasFile:false}};
  if(doc.uri.scheme!=='file')throw Error('Сохраните файл внутри открытого проекта и обновите контекст.');
  const name=path.relative(root,doc.uri.fsPath).split(path.sep).join('/');
  const version=doc.version,selection=editor.selection;
  await safePath(root,name);
  if(doc.getText().length>64000)throw Error('Открытый файл превышает лимит контекста');
  let scope='Весь файл';
  if(selection&&!selection.isEmpty){
    const first=selection.start.line+1,last=selection.end.line+(selection.end.character===0?0:1);
    scope=first===last?'Строка '+first:'Строки '+first+'–'+last;
  }
  return {root,doc,name,version,selection,view:{id,label:name,hasFile:true,scope,dirty:doc.isDirty}};
}
function check(binding,root,documents){
  const doc=binding.doc;
  if(root!==binding.root||doc&&(doc.isClosed||!documents.includes(doc)||doc.version!==binding.version||path.relative(root,doc.uri.fsPath).split(path.sep).join('/')!==binding.name)){
    throw Error('Файл или проект изменился. Обновите контекст Artex перед отправкой.');
  }
}
function request(binding,message){
  if(!binding||message.binding!==binding.view.id)throw Error('Обновите контекст Artex перед отправкой.');
  if(typeof message.kind!=='string'||!Object.hasOwn(actions,message.kind))throw Error('Неизвестное действие Artex');
  const {kind}=message,action=actions[kind],text=message.prompt.trim();
  if(kind==='write'&&!text)throw Error('Опишите задачу для Artex.');
  if(kind!=='write'&&!binding.name)throw Error('Откройте файл и обновите контекст Artex.');
  const focus=binding.name?'Фокус задачи — '+JSON.stringify(binding.name)+', '+binding.view.scope.toLowerCase()+'.':'';
  const choice=message.skill||'auto';
  const skill=skills.resolve(catalog,choice,text);
  if(!skill&&!['auto','off'].includes(choice))throw Error('Навык недоступен');
  const readOnly=kind==='explain'||!!skill?.tool;
  return {
    prompt:[action.instruction,focus,skill?.text,readOnly?'':'Подготовь изменения через propose_patch для просмотра пользователем.',text].filter(Boolean).join('\n'),
    options:{assistant:'artex',binding,tool:skill?.tool,role:action.role,mode:'review',readOnly,
      displayPrompt:[action.title,focus,skill?.name,text].filter(Boolean).join('\n'),
      contextPaths:binding.name?[binding.name]:[]}
  };
}
function localResult(binding,tool,question){
  const input=skills.material(question,'');
  if(!binding.doc||input!==question||/^[\[{]/.test(input))return skills.run(tool,input);
  const text=binding.doc.getText(binding.selection?.isEmpty?undefined:binding.selection);
  return skills.run(tool,text);
}
const escapeHtml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const markup=`
<div class="agent-switch" role="group" aria-label="Помощник">
  <button type="button" id="use-mango" aria-pressed="true">Mango</button>
  <button type="button" id="use-artex" aria-pressed="false">Artex</button>
</div>
<section id="artex" aria-label="Artex" hidden>
  <div class="artex-title">
    <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="#7152e6"/>
      <path d="M8 30 20 8l12 22h-6l-6-12-6 12z" fill="white"/>
      <path d="m20 23 1.6 4.4L26 29l-4.4 1.6L20 35l-1.6-4.4L14 29l4.4-1.6z" fill="#e5d9ff"/>
    </svg>
    <div><h1>Artex</h1><span>Помощник по коду</span></div>
  </div>
  <div class="artex-file">
    <div><strong id="artex-name"></strong><span id="artex-scope"></span></div>
    <button type="button" id="artex-refresh" title="Взять текущий файл и выделение" aria-label="Обновить контекст">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 4v6h-6M3 20v-6h6"/><path d="M4 9a8.5 8.5 0 0 1 15-3l2 4M20 15a8.5 8.5 0 0 1-15 3l-2-4"/></svg>
    </button>
  </div>
  <div class="artex-actions" role="group" aria-label="Что сделать с кодом">
    ${Object.entries(actions).map(([key,a])=>'<button type="button" id="artex-'+key+'" aria-pressed="false">'+a.title+'</button>').join('')}
  </div>
  <label>Навык Artex
    <select id="artex-skills">
      <option value="auto">Автоподбор</option><option value="off">Без навыка</option>
      ${catalog.map(s=>'<option value="'+escapeHtml(s.id)+'">'+escapeHtml(s.name)+(s.tool?' · локально':'')+'</option>').join('')}
    </select>
  </label>
  <p id="artex-hint"></p>
</section>`;
module.exports={capture,check,request,markup,localResult};

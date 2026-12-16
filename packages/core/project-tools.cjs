'use strict';
const crypto = require('node:crypto');
const {meta,resolver} = require('./module-resolution.cjs');
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const source = /(?:\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|gradle|cs|php|rb|json|md|ya?ml)|(?:^|\/)(?:pom\.xml|gradle\.properties|go\.(?:mod|work)))$/i;

// Static observations only. Never load a project's build scripts or language runtime.
function inspectFile(file, hash=digest(file.text)) {
  const symbols = [], routes = [], imports = [];
  const jvm=/\.(?:java|kt|kts)$/.test(file.path), go=file.path.endsWith('.go');
  let importBlock=false;
  file.text.split(/\r?\n/).forEach((text,index)=>{
    const line=index+1;
    if (/^\s*(?:\/\/|#|\/\*|\*)/.test(text)) return;
    const t = text.trimStart();
    if (jvm) {
      const plain=t.replace(/^(?:(?:public|private|protected|static|final|abstract|synchronized|sealed|data|value|internal|open|suspend|override|inline|actual|expect|native|default|strictfp|external|operator|infix|tailrec)\s+)+/,'');
      const type=plain.match(/^(?:enum\s+class|class|record|enum|interface|object|typealias)\s+([\w$]+)/);
      if (type) symbols.push({name:type[1],line,kind:'type'});
      else if (!/^(?:return|throw|new|if|for|while|case|else|switch|yield)\b/.test(plain)) {
        const method=plain.match(/^fun\s+(?:<[^>]+>\s*)?(?:[\w.<>?]+\.)?([\w$]+)\s*\(/)
          || (file.path.endsWith('.java') && plain.match(/^(?:<[^>]+>\s*)?[\w.$]+(?:<[^;{}()]+>)?(?:\[\])*\s+([\w$]+)\s*\(/));
        if (method) symbols.push({name:method[1],line,kind:'method'});
      }
      const imp=t.match(/^import\s+(?:static\s+)?([\w.]+)(?:\*)?/);
      if (imp) imports.push({specifier:imp[1],line,language:'jvm'});
      return;
    }
    if (go) {
      const symbol=t.match(/^(?:func\s+(?:\([^)]*\)\s*)?|type\s+)(\w+)/);
      if (symbol) symbols.push({name:symbol[1],line});
      if (/^import\s*\(/.test(t)) importBlock=true;
      if (importBlock && t.startsWith(')')) importBlock=false;
      const imp=(importBlock||t.startsWith('import ')) && t.match(/^(?:import\s+)?(?:[\w.]+\s+)?["`]([^"`]+)["`]/);
      if (imp) imports.push({specifier:imp[1],line,language:'go'});
      return;
    }
    const symbol=t.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|interface|type|enum|def|pub\s+fn|fn)\s+([\w$]+)/)
      || t.match(/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:function\b|[^;]*=>)/);
    if (symbol) symbols.push({name:symbol[1],line});
    const route=t.match(/(?:\b(?:app|router|server)\.|@\w+\.)(get|post|put|patch|delete|head|options)\s*\(\s*['"]([^'"]+)['"]/i);
    if (route) routes.push({method:route[1].toUpperCase(),route:route[2],line});
    if (file.path.endsWith('.py')) {
      const imp=t.match(/^(?:from\s+([.\w]+)\s+import\s+([\w*]+)|import\s+([\w.]+))/);
      if (imp) imports.push({specifier:imp[1] && /^\.+$/.test(imp[1]) ? imp[1]+imp[2] : imp[1]||imp[3],line,language:'python'});
    } else if (/\.[cm]?[jt]sx?$/.test(file.path)) {
      for (const imp of t.matchAll(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g))
        imports.push({specifier:imp[1],line});
    }
  });
  return {path:file.path,hash,dirty:!!file.dirty,symbols,routes,imports};
}

async function projectMap(workspace,{maxFiles=16384,maxBytes=32*1024*1024,cache,signal}={}) {
  const names=await workspace.list(), files=[], omitted=[], metadata=new Map(), warnings=new Set();
  const next=new Map();
  let bytes=0, reused=0;
  // Bound simultaneous file handles. Commit results in traversal order to preserve
  // byte/file limits, resolution order and the previous cache after cancellation.
  const candidates=names.filter(name=>source.test(name));
  for(let start=0;start<candidates.length;){
    signal?.throwIfAborted();
    if(files.length>=maxFiles||bytes>=maxBytes){
      const reason=files.length>=maxFiles?'file_limit':'byte_limit';
      for(const name of candidates.slice(start))omitted.push({path:name,reason});
      break;
    }
    const chunk=candidates.slice(start,start+Math.min(8,maxFiles-files.length));
    start+=chunk.length;
    const batch=await Promise.all(chunk.map(async name=>{
      try{return {name,file:await workspace.read(name)};}catch{return {name};}
    }));
    signal?.throwIfAborted();
    for(const {name,file} of batch){
      if(bytes>=maxBytes){omitted.push({path:name,reason:'byte_limit'});continue;}
      if(!file){omitted.push({path:name,reason:'unreadable_or_excluded'});continue;}
      const size=Buffer.byteLength(file.text);
      if (bytes+size>maxBytes) {omitted.push({path:name,reason:'byte_limit'});continue;}
      bytes+=size;
      const hash=digest(file.text);
      let record=cache?.get(name);
      if (record?.file.hash===hash) reused++;
      else record={file:inspectFile(file,hash),metadata:meta(file)};
      next.set(name,record);
      if (Object.keys(record.metadata).length) metadata.set(name,record.metadata);
      files.push({...record.file,dirty:!!file.dirty});
    }
  }
  const targets=resolver(files,metadata,warnings);
  let edges=0;
  for (const file of files) {
    const imports=[];
    for (const item of file.imports) {
      if (edges>=50000) {warnings.add(file.path);break;}
      const resolved=targets(file,item);
      if (!resolved.length) imports.push(item);
      for (const target of resolved) {
        if (edges>=50000) {warnings.add(file.path);break;}
        imports.push({...item,target});edges++;
      }
    }
    file.imports=imports;
  }
  if (cache) {cache.clear();for(const [k,v] of next) cache.set(k,v);}
  return {version:1,files,omitted,warnings:[...warnings],reused,totalFiles:names.length,scannedBytes:bytes,partial:omitted.length>0||warnings.size>0};
}


const md = value => String(value).replace(/[\\`*_[\]<>|]/g,'\\$&').replace(/[\r\n]/g,' ');
function documentation(map, kind='api') {
  if (!['api','readme'].includes(kind)) throw Error('Unknown documentation kind');
  const lines = [kind==='api'?'# API — обзор по исходникам':'# Карта проекта', '',
    'Черновик из статического анализа. Проверьте авторизацию, схемы запросов, ответы и примеры перед публикацией.',
    map.partial?'Обзор неполный: часть файлов исключена или превышает лимит.':'Обзор охватывает доступные текстовые файлы в пределах настроенных лимитов.', ''];
  for (const file of map.files) {
    const entries = kind==='api'?file.routes:file.symbols;
    if (!entries.length) continue;
    lines.push(`## ${md(file.path)}`, '');
    for (const item of entries) lines.push(`- ${md(kind==='api'?item.method+' '+item.route:item.name)} — ${md(file.path)}:${item.line}`);
    lines.push('');
  }
  if (lines.length===5) lines.push('Поддерживаемые объявления не обнаружены. Выберите файлы и используйте Docs AI для подробного разбора.');
  return lines.join('\n')+'\n';
}

function staleness(previous, map) {
  if (!previous) return {tracked:false, changed:[], removed:[], added:[]};
  const current = Object.fromEntries(map.files.map(f=>[f.path,f.hash]));
  return {tracked:true, changed:Object.keys(current).filter(p=>previous[p] && previous[p]!==current[p]),
    removed:map.partial?[]:Object.keys(previous).filter(p=>!Object.hasOwn(current,p)),
    added:Object.keys(current).filter(p=>!Object.hasOwn(previous,p)), partial:map.partial};
}

function flattenTranslations(value, prefix='', result=Object.create(null)) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw Error('Translation catalog must be a JSON object');
  for (const [key, item] of Object.entries(value)) {
    const name=prefix?prefix+'.'+key:key;
    if (Object.hasOwn(result,name)) throw Error('Ambiguous translation key: '+name);
    if (typeof item==='string') result[name]=item;
    else if (item && typeof item==='object' && !Array.isArray(item)) flattenTranslations(item,name,result);
    else throw Error('Translation values must be strings or nested objects');
  }
  return result;
}
function placeholders(text) {
  const found=[];
  const endAt=(text,start)=>{let depth=0;for(let i=start;i<text.length;i++){if(text[i]==='{')depth++;if(text[i]==='}'&&--depth===0)return i;}return -1;};
  const visit=text=>{
    for(const m of text.matchAll(/%(?:\d+\$)?[sdif]/g))found.push(m[0]);
    for(let i=0;i<text.length;i++){
      if(text[i]!=='{')continue;
      if(text[i+1]==='{'){const end=text.indexOf('}}',i+2);if(end>=0){const name=text.slice(i+2,end).trim();if(/^[\w.]+$/.test(name))found.push(name);i=end+1;}continue;}
      const end=endAt(text,i);if(end<0)break;
      const body=text.slice(i+1,end),match=body.match(/^\s*([\w.]+)\s*(?:,\s*(plural|selectordinal|select|number|date|time)\s*(?:,([\s\S]*))?)?$/);
      if(match){found.push(match[1]);if(['plural','selectordinal','select'].includes(match[2])){const branches=match[3]||'';for(let j=0;j<branches.length;j++){if(branches[j]!=='{')continue;const stop=endAt(branches,j);if(stop<0)break;visit(branches.slice(j+1,stop));j=stop;}}}
      i=end;
    }
  };
  visit(text);return found.sort();
}
function compareTranslations(base, target, glossary={}) {
  const a=flattenTranslations(base), b=flattenTranslations(target), issues=[];
  for (const [key, value] of Object.entries(a)) {
    if (!Object.hasOwn(b,key)) { issues.push({key,kind:'missing'}); continue; }
    if (!b[key].trim()) issues.push({key,kind:'empty'});
    if (JSON.stringify(placeholders(value))!==JSON.stringify(placeholders(b[key]))) issues.push({key,kind:'placeholders',expected:placeholders(value),actual:placeholders(b[key])});
    for (const [term, translation] of Object.entries(glossary)) {
      if (typeof translation!=='string') throw Error('Glossary values must be strings');
      if (term && value.toLocaleLowerCase().includes(term.toLocaleLowerCase()) && !b[key].toLocaleLowerCase().includes(translation.toLocaleLowerCase())) issues.push({key,kind:'glossary',term,expected:translation});
    }
  }
  for (const key of Object.keys(b)) if (!Object.hasOwn(a,key)) issues.push({key,kind:'extra'});
  return {baseKeys:Object.keys(a).length,targetKeys:Object.keys(b).length,issues};
}
module.exports={projectMap,inspectFile,documentation,staleness,compareTranslations,flattenTranslations,placeholders,digest};

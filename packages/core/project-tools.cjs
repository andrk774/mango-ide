'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const {safeRelative} = require('./workspace.cjs');
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const source = /\.(?:[cm]?[jt]sx?|py|go|rs|java|cs|php|rb|json|md|ya?ml)$/i;

// These are navigable static observations, not an executed parser or a complete API contract.
function inspectFile(file) {
  const symbols = [], routes = [], imports = [];
  file.text.split(/\r?\n/).forEach((text, index) => {
    const line = index + 1;
    const symbol = text.match(/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|def|func|pub\s+fn|fn)\s+([\w$]+)/);
    if (symbol) symbols.push({name:symbol[1], line});
    const route = text.match(/(?:\b(?:app|router|server)\.|@\w+\.)(get|post|put|patch|delete|head|options)\s*\(\s*['"]([^'"]+)['"]/i);
    if (route) routes.push({method:route[1].toUpperCase(), route:route[2], line});
    const imported = text.match(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/);
    if (imported) imports.push({specifier:imported[1], line});
    if (file.path.endsWith('.py')) {
      const python = text.match(/^\s*(?:from\s+([.\w]+)\s+import\s+([\w*]+)|import\s+([\w.]+))/);
      if (python) imports.push({specifier:python[1] && /^\.+$/.test(python[1]) ? python[1]+python[2] : python[1]||python[3], line, language:'python'});
    }
  });
  return {path:file.path, hash:digest(file.text), dirty:!!file.dirty, symbols, routes, imports};
}

async function projectMap(workspace, {maxFiles=512, maxBytes=3*1024*1024}={}) {
  const names = await workspace.list(), files = [], omitted = [];
  let bytes = 0;
  for (const name of names.filter(name=>source.test(name))) {
    if (files.length >= maxFiles) { omitted.push({path:name, reason:'file_limit'}); continue; }
    if (bytes >= maxBytes) { omitted.push({path:name, reason:'byte_limit'}); continue; }
    let file;
    try { file = await workspace.read(name); } catch { omitted.push({path:name, reason:'unreadable_or_excluded'}); continue; }
    bytes += Buffer.byteLength(file.text);
    if (bytes > maxBytes) { omitted.push({path:name, reason:'byte_limit'}); continue; }
    files.push(inspectFile(file));
  }
  const available = new Set(names);
  for (const file of files) for (const item of file.imports) {
    if (item.language==='python') {
      const match=item.specifier.match(/^(\.*)([\w.]*)$/), depth=match[1].length, module=match[2].replaceAll('.','/');
      let bases;
      if(depth){let parent=path.posix.dirname(file.path);for(let i=1;i<depth;i++)parent=path.posix.dirname(parent);bases=[path.posix.join(parent,module)];}
      else {bases=[module,'src/'+module];let parent=path.posix.dirname(file.path);while(parent!=='.'){bases.push(path.posix.join(parent,module));parent=path.posix.dirname(parent);}}
      item.target=bases.flatMap(base=>[base+'.py',base+'/__init__.py']).find(name=>available.has(name))||null;continue;
    }
    if (!item.specifier.startsWith('.')) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file.path),item.specifier));
    try { safeRelative(base); } catch { continue; }
    item.target = [base,...['.ts','.tsx','.js','.mjs','.cjs','.json','/index.ts','/index.js'].map(s=>base+s)].find(n=>available.has(n)) || null;
  }
  return {version:1, files, omitted, totalFiles:names.length, scannedBytes:Math.min(bytes,maxBytes), partial:omitted.length>0};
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

'use strict';
// Resolve against the files admitted by Workspace only. No config or source code is executed.
const p = require('node:path').posix;
const {safeRelative} = require('./workspace.cjs');
const configPattern = /^(?:js|ts)config(?:\.[\w-]+)*\.json$/i;
const extensions = ['.ts','.tsx','.mts','.cts','.d.ts','.js','.jsx','.mjs','.cjs','.json'];
function local(dir, spec) {
  if (!spec || p.isAbsolute(spec) || spec.includes('\\')) return;
  const name = p.join(dir,spec);
  if (name === '.') return name;
  try { return safeRelative(name); } catch { return; }
}
function parents(dir) {
  const result = [];
  for (;;) {
    result.push(dir);
    const parent = p.dirname(dir);
    if (dir === parent) return result;
    dir = parent;
  }
}
function parseConfig(text) {
  // Keep quoted URLs, escaped quotes and strings containing commas intact.
  const token = /"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
  const clean = text.replace(/^\uFEFF/,'').replace(token,s=>s[0]==='"'?s:' ');
  const cfg = JSON.parse(clean.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[\]}])/g,s=>s===','?'':s));
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw Error('Expected compiler options');
  return cfg;
}
function meta(file) {
  const base = p.basename(file.path);
  if (configPattern.test(base)) {
    try { return {config:parseConfig(file.text)}; } catch { return {invalid:true}; }
  }
  if (base==='go.mod') return {module:file.text.match(/^\s*module\s+"?([^\s"]+)/m)?.[1]};
  if (/\.(?:java|kt|kts)$/.test(base)) return {pkg:file.text.match(/^\s*package\s+([\w.]+)/m)?.[1]||''};
  return {};
}
function resolver(files, metadata, warnings) {
  const names = new Set(files.map(f=>f.path)), configs = new Map(), modules = [], jvm = new Map(), goDirs = new Map();
  function config(name, chain=[]) {
    if (configs.has(name)) return configs.get(name);
    if (chain.includes(name) || chain.length>12) return {};
    const data = metadata.get(name)?.config;
    if (!data) return {};
    const dir=p.dirname(name);
    let parent={};
    if (typeof data.extends==='string') {
      const next=data.extends.startsWith('.') && local(dir,data.extends);
      const base=next && [next,next+'.json'].find(n=>metadata.get(n)?.config);
      if (base && !chain.includes(base) && chain.length<12) parent=config(base,[...chain,name]);
      else warnings.add(name);
    }
    const opts=data.compilerOptions || {};
    const base=typeof opts.baseUrl==='string'?local(dir,opts.baseUrl):parent.base;
    let paths=parent.paths||[];
    if (opts.paths && typeof opts.paths==='object') {
      paths=Object.entries(opts.paths).filter(([key,values])=>key && key.split('*').length<=2 && Array.isArray(values))
        .map(([key,values])=>({key,dir:base??dir,values:values.filter(x=>typeof x==='string').slice(0,32)}))
        .sort((a,b)=>Number(a.key.includes('*'))-Number(b.key.includes('*')) || b.key.split('*')[0].length-a.key.split('*')[0].length);
    }
    const result={paths,base}; configs.set(name,result); return result;
  }
  for (const file of files) {
    const name=file.path, d=metadata.get(name), dir=p.dirname(name);
    if (d?.invalid) warnings.add(name);
    if (d?.module) modules.push({id:d.module,dir});
    if (name.endsWith('.go') && !name.endsWith('_test.go')) {
      if (!goDirs.has(dir)) goDirs.set(dir,[]);
      goDirs.get(dir).push(name);
    }
    if (d?.pkg) {
      const types=new Set([p.parse(name).name,...file.symbols.filter(x=>x.kind==='type').map(x=>x.name)]);
      for (const type of types) {
        const key=d.pkg+'.'+type;
        jvm.set(key,jvm.has(key)?null:name);
      }
    }
  }
  modules.sort((a,b)=>b.id.length-a.id.length);
  function resolveFile(base) {
    if (!base) return;
    const replacements={'.js':['.ts','.tsx','.d.ts'],'.jsx':['.tsx'],'.mjs':['.mts'],'.cjs':['.cts']};
    const ext=p.extname(base);
    for (const suffix of replacements[ext]||[]) {
      const candidate=base.slice(0,-ext.length)+suffix;
      if (names.has(candidate)) return candidate;
    }
    if (names.has(base)) return base;
    for (const stem of [base,p.join(base,'index')]) {
      for (const suffix of extensions) if (names.has(stem+suffix)) return stem+suffix;
    }
  }
  const nearest=new Map();
  function settings(dir) {
    if (!nearest.has(dir)) {
      const name=parents(dir).flatMap(x=>[p.join(x,'tsconfig.json'),p.join(x,'jsconfig.json')]).find(x=>metadata.has(x));
      nearest.set(dir,name?config(name):{});
    }
    return nearest.get(dir);
  }
  function js(dir,id) {
    if (id.startsWith('.')) return resolveFile(local(dir,id));
    const {paths=[],base}=settings(dir);
    for (const rule of paths) {
      const [head,tail]=rule.key.split('*');
      if (tail===undefined?id!==head:(!id.startsWith(head)||!id.endsWith(tail)||id.length<head.length+tail.length)) continue;
      const part=tail===undefined?'':id.slice(head.length,id.length-tail.length);
      for (const value of rule.values) {
        const target=resolveFile(local(rule.dir,value.replace('*',()=>part)));
        if (target) return target;
      }
      break;
    }
    if (base) return resolveFile(local(base,id));
  }
  return function targets(file,item) {
    const dir=p.dirname(file.path), id=item.specifier;
    if (item.language==='python') {
      const match=id.match(/^(\.*)([\w.]*)$/);
      if (!match) return [];
      const depth=match[1].length, mod=match[2].replaceAll('.','/'), dirs=parents(dir);
      const roots=depth?dirs.slice(depth-1,depth):['.','src',...dirs];
      const target=roots.flatMap(d=>[p.join(d,mod)+'.py',p.join(d,mod,'__init__.py')]).find(n=>names.has(n));
      return target?[target]:[];
    }
    if (item.language==='jvm') {
      let key=id;
      while (key.includes('.')) {
        if (jvm.has(key)) return jvm.get(key)?[jvm.get(key)]:[];
        key=key.slice(0,key.lastIndexOf('.'));
      }
      return [];
    }
    if (item.language==='go') {
      const mod=modules.find(m=>id===m.id||id.startsWith(m.id+'/'));
      if (!mod) return [];
      const target=id===mod.id?mod.dir:local(mod.dir,id.slice(mod.id.length+1));
      return (goDirs.get(target)||[]).filter(n=>n!==file.path);
    }
    const target=js(dir,id);
    return target?[target]:[];
  };
}
module.exports={resolver,meta};

'use strict';
const path=require('node:path');
const {safeRelative}=require('./workspace.cjs');

// Static, literal-only discovery. Project text is never executed or treated as policy.
// This is deliberately not a module loader: unresolved/dynamic/package imports stay out.
function jsTokens(text){
 const tokens=[];let i=0;
 while(i<text.length){
  const c=text[i];
  if(/\s/.test(c)){i++;continue;}
  if(text.startsWith('//',i)){const end=text.indexOf('\n',i+2);i=end<0?text.length:end+1;continue;}
  if(text.startsWith('/*',i)){const end=text.indexOf('*/',i+2);i=end<0?text.length:end+2;continue;}
  if(c==='"'||c==="'"||c==='`'){
   const quote=c;let value='',literal=quote!=='`';i++;
   while(i<text.length&&text[i]!==quote){if(text[i]==='\\'){literal=false;i+=2;}else value+=text[i++];}
   i++;tokens.push({kind:literal?'string':'opaque',value});continue;
  }
  if(/[\w$]/.test(c)){const start=i++;while(i<text.length&&/[\w$]/.test(text[i]))i++;tokens.push({kind:'word',value:text.slice(start,i)});continue;}
  tokens.push({kind:'punct',value:c});i++;
 }
 return tokens;
}
function jsImports(text){
 const tokens=jsTokens(text),result=[];
 for(let i=0;i<tokens.length;i++){
  const token=tokens[i];if(token.kind!=='word'||!['import','export','require'].includes(token.value)||tokens[i-1]?.value==='.')continue;
  if(tokens[i+1]?.kind==='string'&&token.value==='import'){result.push(tokens[i+1].value);continue;}
  if(tokens[i+1]?.value==='('&&tokens[i+2]?.kind==='string'&&tokens[i+3]?.value===')'&&token.value!=='export'){result.push(tokens[i+2].value);continue;}
  if(token.value==='require')continue;
  for(let j=i+1;j<Math.min(tokens.length,i+80);j++){
   if(tokens[j].value===';')break;
   if(tokens[j].kind==='word'&&tokens[j].value==='from'&&tokens[j+1]?.kind==='string'){result.push(tokens[j+1].value);break;}
  }
 }
 return [...new Set(result)].filter(value=>value.startsWith('./')||value.startsWith('../'));
}
function pythonImports(text){
 // Ignore comments and strings, including module docstrings. Keep newlines for statement anchors.
 let clean='',i=0;
 while(i<text.length){
  if(text[i]==='#'){const end=text.indexOf('\n',i);i=end<0?text.length:end;continue;}
  if(text[i]==="'"||text[i]==='"'){
   const quote=text.startsWith(text[i].repeat(3),i)?text[i].repeat(3):text[i];i+=quote.length;clean+=' ';
   while(i<text.length&&!text.startsWith(quote,i)){if(text[i]==='\\'){i+=2;continue;}clean+=text[i]==='\n'?'\n':' ';i++;}i+=quote.length;continue;
  }
  clean+=text[i++];
 }
 const result=[];
 for(const line of clean.replace(/\\\r?\n/g,' ').split(/\r?\n/)){
  const from=line.match(/^\s*from\s+([.\w]+)\s+import\s+(.+)$/);
  if(from){result.push({module:from[1],children:from[2].replace(/[()]/g,'').split(',').map(s=>s.trim().split(/\s+/)[0]).filter(s=>/^[A-Za-z_]\w*$/.test(s))});continue;}
  const imported=line.match(/^\s*import\s+(.+)$/);
  if(imported)for(const item of imported[1].split(',')){const module=item.trim().split(/\s+/)[0];if(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(module))result.push({module,children:[]});}
 }
 return result;
}
function normalized(base,value){try{return safeRelative(path.posix.normalize(path.posix.join(base,value)));}catch{return null;}}
function jsCandidates(file,specifier){
 const relative=normalized(path.posix.dirname(file),specifier);if(!relative)return [];
 const ext=path.posix.extname(relative);
 if(ext)return /\.[cm]?jsx?$/.test(ext)?[relative.replace(/\.[cm]?jsx?$/,'.ts'),relative.replace(/\.[cm]?jsx?$/,'.tsx'),relative]:[relative];
 return [relative,...['.ts','.tsx','.js','.jsx','.mjs','.cjs','.json'].map(ext=>relative+ext),...['.ts','.tsx','.js','.jsx'].map(ext=>relative+'/index'+ext)];
}
function pythonGroups(file,item){
 const dots=item.module.match(/^\.+/)?.[0].length||0,modulePath=item.module.slice(dots).replaceAll('.','/');
 let bases;
 if(dots){let base=path.posix.dirname(file);for(let i=1;i<dots;i++)base=path.posix.join(base,'..');bases=[base];}
 else bases=[path.posix.dirname(file),'.'];
 const roots=[...new Set(bases.map(base=>normalized(base,modulePath||'__init__')).filter(Boolean))];
 const groups=[];
 if(modulePath)groups.push(roots.flatMap(p=>[p+'.py',p+'/__init__.py']));
 else groups.push(roots.map(p=>p+'.py'));
 for(const child of item.children)groups.push(roots.flatMap(p=>{const base=modulePath?p:path.posix.dirname(p);return [base+'/'+child+'.py',base+'/'+child+'/__init__.py'];}));
 return groups;
}
function relatedTests(file){
 const ext=path.posix.extname(file),dir=path.posix.dirname(file),stem=path.posix.basename(file,ext);
 if(!['.py','.ts','.tsx','.js','.jsx','.mjs','.cjs'].includes(ext)||/^test_|[.]test$|[.]spec$/.test(stem))return [];
 return [...new Set([`test_${stem}${ext}`,`${stem}.test${ext}`,`${stem}.spec${ext}`,`tests/test_${stem}${ext}`,`tests/${stem}.test${ext}`,`__tests__/${stem}${ext}`].map(name=>normalized(dir,name)).filter(Boolean))];
}
async function prepareContext(workspace,paths){
 const files=await workspace.context(paths),omitted=[],seen=new Set(files.map(f=>f.path));
 const attempted=new Set();let total=files.reduce((sum,f)=>sum+Buffer.byteLength(f.text),0),reads=0;
 const note=(file,reason)=>{if(omitted.length<64&&!omitted.some(x=>x.path===file&&x.reason===reason))omitted.push({path:file,reason});};
 const add=async candidates=>{
  for(const candidate of [...new Set(candidates)]){
   if(seen.has(candidate))return;
   try{safeRelative(candidate);}catch{continue;}
   if(attempted.has(candidate))continue;
   if(files.length>=24){note(candidate,'file-limit');return;}
   if(reads>=256){note(candidate,'discovery-limit');return;}
   attempted.add(candidate);reads++;
   let file;try{file=await workspace.read(candidate);}catch(error){if(['ENOENT','ENOTDIR','EISDIR'].includes(error.code))continue;note(candidate,'unavailable-or-excluded');return;}
   const bytes=Buffer.byteLength(file.text);
   if(total+bytes>workspace.maxBytes){note(candidate,'byte-limit');return;}
   files.push(file);seen.add(candidate);total+=bytes;return;
  }
 };
 // Keep explicit selections first, then their dependency graph. Related tests follow
 // so a large test suite cannot displace a selected source's direct dependencies.
 for(let index=0;index<files.length;index++){
  const file=files[index];
  if(/\.[cm]?[jt]sx?$/.test(file.path))for(const specifier of jsImports(file.text))await add(jsCandidates(file.path,specifier));
  else if(file.path.endsWith('.py'))for(const item of pythonImports(file.text))for(const group of pythonGroups(file.path,item))await add(group);
 }
 const dependencyCount=files.length;
 for(const selected of paths)for(const test of relatedTests(selected))await add([test]);
 for(let index=dependencyCount;index<files.length;index++){
  const file=files[index];
  if(/\.[cm]?[jt]sx?$/.test(file.path))for(const specifier of jsImports(file.text))await add(jsCandidates(file.path,specifier));
  else if(file.path.endsWith('.py'))for(const item of pythonImports(file.text))for(const group of pythonGroups(file.path,item))await add(group);
 }
 return {files,omitted};
}
module.exports={prepareContext};

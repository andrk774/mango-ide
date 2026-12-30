'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {actions,decode,executable,checkedFile}=require('../structural');

const uri=file=>({scheme:'file',fsPath:file,toString:()=>file});
async function fixture(t){
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'mango-syntax-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,'Тест & 1.js'),text='const x = "💡"; console.log(x);\r\n';
  await fs.writeFile(file,text);
  const doc={uri:uri(file),version:1,languageId:'javascript',getText:()=>text,
    positionAt:character=>({line:0,character})};
  const inputs=['console.log($A)','logger($A)'],calls=[],edits=[];
  const assistant={root:()=>root,previews:new Map()};
  const v={
    workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({})}),applyEdit:edit=>{edits.push(edit);return true}},
    Uri:{parse:address=>({toString:()=>address}),file:uri},
    Range:class{constructor(start,end){this.start=start;this.end=end}},
    WorkspaceEdit:class{constructor(){this.changes=[]}replace(uri,range,text){this.changes.push({uri,range,text})}},
    commands:{executeCommand:async(...args)=>{calls.push(args)}},
    window:{activeTextEditor:{document:doc,selection:{isEmpty:true}},
      showQuickPick:items=>items[0],showInputBox:()=>inputs.shift(),showInformationMessage:()=> 'Применить',
      showTextDocument:(doc,options)=>calls.push(['show',doc,options])}
  };
  const cli={executable:async tool=>'bin/'+tool,
    query:async()=>({hits:[{start:16,end:30,text:'console.log(x)',replacement:'logger(x)'}],proposed:text.replace('console.log','logger')}),
    compare:async(bin,other,value)=>{assert.equal(other,file);assert.equal(value,text);return 'No syntactic changes.'}};
  return {v,root,assistant,doc,text,file,calls,edits,commands:actions(v,assistant,cli)};
}

test('syntax commands are exposed for trusted local documents and CLI paths are machine-only',()=>{
  const c=require('../package.json').contributes;
  for(const key of ['syntaxSearch','syntaxReplace','structuralDiff']){
    const id='mango.dev.'+key;
    assert.equal(c.commands.find(x=>x.command===id).enablement,'isWorkspaceTrusted && resourceScheme == file');
    assert(c.menus['mango.developerMenu'].some(x=>x.command===id));
  }
  for(const key of ['mango.astGrepPath','mango.difftasticPath'])assert.equal(c.configuration.properties[key].scope,'machine');
});

test('byte spans preserve Unicode, CRLF and empty replacement, mismatches and overlaps fail closed',()=>{
  const row=(start,end,text,replacement)=>({range:{byteOffset:{start,end}},text,replacement,replacementOffsets:{start,end}});
  const source='💡 a(); b();\r\n';
  const rows=[row(10,13,'b()',''),row(5,8,'a()','c(\n1)')];
  const result=decode(source,JSON.stringify(rows),true);
  assert.equal(result.proposed,'💡 c(\r\n1); ;\r\n');
  assert.equal(result.hits[0].start,3);
  assert.throws(()=>decode(source,JSON.stringify([row(5,8,'b()','c()')]),true),/не совпадает/);
  assert.throws(()=>decode(source,JSON.stringify([rows[1],rows[1]]),true),/пересекаются/);
  assert.throws(()=>decode(source,JSON.stringify(Array(501).fill(rows[1])),true),/500/);
});

test('search selects the exact range and comparison presents a read-only report',async t=>{
  const {commands,calls,assistant,edits}=await fixture(t);
  await commands.syntaxSearch();
  assert.equal(calls[0][2].selection.start.character,16);
  await commands.structuralDiff();
  assert.match(assistant.previews.get(calls[1][1].toString()),/No syntactic changes/);
  assert.equal(edits.length,0);
});

test('preview precedes explicit approval and applies one undoable edit without a disk write',async t=>{
  const {commands,v,calls,assistant,edits,file,text}=await fixture(t);
  v.window.showInformationMessage=()=>{
    assert.equal(calls[0][0],'vscode.diff');
    assert.equal(assistant.previews.get(calls[0][1].toString()),text);
    assert.equal(assistant.previews.get(calls[0][2].toString()),text.replace('console.log','logger'));
    assert.equal(edits.length,0);
    return 'Применить';
  };
  await commands.syntaxReplace();
  assert.equal(edits.length,1);assert.equal(edits[0].changes[0].text,'logger(x)');
  assert.equal(await fs.readFile(file,'utf8'),text);
});

test('cancellation, newer buffer, lost trust, secret and external files cannot reach applyEdit',async t=>{
  for(const scenario of ['cancel','change','trust']){
    const {v,commands,doc,edits}=await fixture(t);
    v.window.showInformationMessage=()=>{
      if(scenario==='cancel')return;
      if(scenario==='change')doc.version++;
      if(scenario==='trust')v.workspace.isTrusted=false;
      return 'Применить';
    };
    if(scenario==='cancel')await commands.syntaxReplace();
    else await assert.rejects(commands.syntaxReplace(),/изменился/);
    assert.equal(edits.length,0);
  }
  const {v,commands,root}=await fixture(t);
  v.workspace.isTrusted=false;
  await assert.rejects(commands.syntaxSearch(),/доверие/);
  await assert.rejects(checkedFile(root,uri(path.join(root,'.env'))),/Секретный/);
  await assert.rejects(checkedFile(root,uri(path.join(root,'..','file.js'))),/проекте/);
  const tool=path.join(root,process.platform==='win32'?'ast-grep.exe':'ast-grep');
  await fs.writeFile(tool,'',{mode:0o755});
  await assert.rejects(executable('ast',root,tool),/mango.astGrepPath/);
  await assert.rejects(executable('ast',root,'',root),/mango.astGrepPath/);
  await assert.rejects(executable('ast',root,'./ast-grep'),/mango.astGrepPath/);
});

if(process.env.MANGO_AST_GREP&&process.env.MANGO_DIFFT){
  test('installed ast-grep and Difftastic read stdin, preserve CRLF and leave the source unchanged',async t=>{
    const {root,file,text,doc,assistant,v,edits,calls}=await fixture(t);
    v.workspace.getConfiguration=()=>({inspect:key=>({globalValue:key==='astGrepPath'?process.env.MANGO_AST_GREP:process.env.MANGO_DIFFT})});
    const commands=actions(v,assistant);
    await commands.syntaxReplace();
    assert.equal(edits[0].changes[0].range.start.character,text.indexOf('console.log'));
    assert.equal(assistant.previews.get(calls[0][2].toString()),text.replace('console.log','logger'));
    doc.getText=()=>text.replace('console.log','console.debug');
    await commands.structuralDiff();
    assert.match(assistant.previews.get(calls.at(-1)[1].toString()),/console\.debug/);
    assert.equal(await fs.readFile(file,'utf8'),text);
    assert.deepEqual(await fs.readdir(root),[path.basename(file)]);
  });
}

test('tool output limits and parse errors do not expose document contents',()=>{
  for(const bad of ['private fixture',[null],['row']]){
    const raw=typeof bad==='string'?bad:JSON.stringify(bad);
    assert.throws(()=>decode('text',raw,false),e=>e.message.startsWith('Некорректный ответ')&&!e.message.includes('private fixture'));
  }
  assert.throws(()=>decode('x',' '.repeat(4*1024*1024)+'[]',false),/Некорректный ответ/);
  assert.throws(()=>decode('x'.repeat(524289),'[]',false),/512/);
});
test('one approval at a time and ownership released after cancel or failure',async t=>{
  const {commands,v,edits}=await fixture(t);
  const waiting=Promise.withResolvers();
  v.window.showInputBox=()=>waiting.promise;
  const pending=commands.syntaxReplace();
  await assert.rejects(commands.syntaxSearch(),/Уже выполняется/);
  waiting.resolve(undefined);
  await pending;
  v.workspace.isTrusted=false;
  await assert.rejects(commands.structuralDiff(),/доверие/);
  v.workspace.isTrusted=true;
  await commands.structuralDiff();
  assert.equal(edits.length,0);
});

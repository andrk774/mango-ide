'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const {StringDecoder}=require('node:string_decoder');
const hash=text=>require('node:crypto').createHash('sha256').update(text).digest('hex');
const p=path.posix;
function family(file) {
  if (/\.test\.[cm]?[jt]s$|(?:^|\/)(?:test-[^/]+|test)\.[cm]?[jt]s$/.test(file)) return 'node';
  if (/(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/.test(file)) return 'pytest';
  if (/_test\.go$/.test(file)) return 'go';
  if (/(?:Test|Tests)\.(?:java|kt)$/.test(file)) return 'jvm';
}
function nearest(file,files,markers) {
  let dir=p.dirname(file);
  for (;;) {
    for(const marker of markers) if(files.has(p.join(dir,marker))) return {dir,marker};
    if(dir===p.dirname(dir))return;
    dir=p.dirname(dir);
  }
}
function discover(file,text,files) {
  const kind=family(file);
  if(!kind)return;
  if(kind==='node' && !/(?:from\s*|require\s*\(\s*|import\s*)['"]node:test['"]/.test(text))return;
  const build=kind==='jvm'?nearest(file,files,['pom.xml','build.gradle','build.gradle.kts']):null;
  if(kind==='jvm'&&!build)return;
  const dir=build?.dir || nearest(file,files,{
    node:['package.json'],go:['go.mod'],pytest:['pytest.ini','pyproject.toml','setup.cfg']
  }[kind])?.dir || '.';
  const pkg=text.match(/^\s*package\s+([\w.]+)/m)?.[1];
  const type=text.match(/\bclass\s+(\w+)/)?.[1]||p.parse(file).name;
  const tests=[],lines=text.split(/\r?\n/);
  let annotation=false;
  for(const [line,s] of lines.entries()){
    let name;
    if(kind==='node')name=s.match(/^(?:test|it)\s*\(\s*(['"])([^'"\\]+)\1\s*,/)?.[2];
    if(kind==='pytest')name=s.match(/^(?:async\s+)?def\s+(test\w*)\s*\(/)?.[1];
    if(kind==='go')name=s.match(/^func\s+(Test[A-Z0-9_]\w*)\s*\(/)?.[1];
    if(kind==='jvm') {
      if(/^\s*@(?:[\w.]+\.)?Test\b/.test(s))annotation=true;
      if(annotation)name=s.match(/\b(?:void|fun)\s+(\w+)\s*\(/)?.[1];
      if(name||/^\s*[^@\s]/.test(s))annotation=false;
    }
    if(name && name.length<=300)tests.push({name,line});
  }
  const ids=new Set(tests.map(t=>t.name));
  return {file,kind,dir,hash:hash(text),tests:ids.size===tests.length?tests:[],
    ...(build?{runner:build.marker==='pom.xml'?'mvn':'gradle',type:pkg?pkg+'.'+type:type}:{})};
}
function plan(suite,name,{python=process.platform==='win32'?'python':'python3',coverage=false}={}) {
  if(name!==undefined&&!suite.tests.some(t=>t.name===name))throw Error('Обновите список тестов');
  const rel='./'+p.relative(suite.dir,suite.file);
  const pattern=name && '^'+name.replace(/[.*+?^`$()|[\]\\]/g,'\\$&')+'$';
  if(suite.kind==='node')return {bin:'node',args:['--test','--test-reporter=tap',
    ...(coverage?['--test-reporter-destination=stdout','--experimental-test-coverage','--test-reporter=lcov','--test-reporter-destination=stderr']:[]),
    ...(name?['--test-name-pattern='+pattern]:[]),rel]};
  if(coverage)throw Error('Построчное покрытие доступно для node:test');
  if(suite.kind==='pytest')return {bin:python,args:['-m','pytest','-q',rel+(name?'::'+name:'')]};
  if(suite.kind==='go'){
    if(!name&&!suite.tests.length)throw Error('Не найдены функции Test в этом файле');
    const selected=pattern||'^('+suite.tests.map(x=>x.name).join('|')+')$';
    return {bin:'go',args:['test','-count=1','-v','-run',selected,p.dirname(rel)]};
  }
  if(suite.runner==='mvn')return {bin:'mvn',args:['-B','-Dtest='+suite.type+(name?'#'+name:''),'test']};
  if(suite.runner==='gradle')return {bin:'gradle',args:['test','--tests',suite.type+(name?'.'+name:'')]};
  throw Error('Неизвестный инструмент тестирования');
}
function coverageFiles(text){
  const files=[];let file;
  for(const line of text.split(/\r?\n/)){
    if(line.startsWith('SF:'))file={path:line.slice(3),lines:[]};
    const data=line.match(/^DA:(\d+),(\d+)/);
    if(data&&file&&Number(data[1])>0&&Number(data[1])<10000000)file.lines.push({line:Number(data[1])-1,count:Number(data[2])});
    if(line==='end_of_record'&&file){if(file.lines.length)files.push(file);file=null;}
  }
  return files;
}
function outcome(kind,name,code,stdout){
  if(code!==0)return 'failed';
  if(kind==='node'){
    const hits=stdout.split(/\r?\n/).filter(l=>l.startsWith('# Subtest: '));
    if(!hits.length || (name&&!hits.includes('# Subtest: '+name)))return 'skipped';
    if(/^# pass 0$/m.test(stdout)||/^1\.\.0$/m.test(stdout))return 'skipped';
  }
  if(kind==='go'&&!/^--- PASS:/m.test(stdout))return 'skipped';
  if(kind==='pytest'&&!/\b\d+ passed\b/.test(stdout))return 'skipped';
  if(kind==='jvm'&&/(?:NO-SOURCE|No tests to run|Tests run: 0,)/.test(stdout)&&!/Tests run: [1-9]|:test\b(?! NO-SOURCE)/.test(stdout))return 'skipped';
  return 'passed';
}
// The runner is only called by an explicit local Test Explorer request. No shell or AI entrypoint.
function platformSpec(spec,platform=process.platform) {
  // On Windows Maven and Gradle are launcher scripts. Only pass fixed build
  // switches and validated Java identifiers, never paths or test display text.
  if(platform!=='win32'||!['mvn','gradle'].includes(spec.bin))return spec;
  if(!spec.args.every(x=>/^[A-Za-z0-9_.:#=-]+$/.test(x)))throw Error('Недопустимый аргумент сборки');
  return {bin:'cmd.exe',args:['/d','/c',spec.bin+(spec.bin==='mvn'?'.cmd':'.bat'),...spec.args]};
}
function execute(spec,cwd,signal,timeout=120000) {
  spec=platformSpec(spec);
  return new Promise((resolve,reject)=>{
    if(signal.aborted)return reject(Error('Запуск отменён'));
    const env={...process.env};delete env.NODE_TEST_CONTEXT;
    const child=spawn(spec.bin,spec.args,{cwd,env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
    let reason='',size=0,stdout='',stderr='';
    function stop(message){
      if(reason)return;
      reason=message;
      if(!child.pid)return;
      if(process.platform!=='win32'){try{process.kill(-child.pid,'SIGKILL');}catch{child.kill();}}
      else child.kill();
    }
    const abort=()=>stop('Запуск отменён'),timer=setTimeout(()=>stop('Истекло время проверки'),timeout);
    signal.addEventListener('abort',abort,{once:true});
    for(const stream of [child.stdout,child.stderr]){
      const decoder=new StringDecoder('utf8');
      stream.on('data',chunk=>{
        size+=chunk.length;if(size>8*1024*1024)return stop('Вывод теста превысил 8 МиБ');
        if(stream===child.stdout)stdout+=decoder.write(chunk);else stderr+=decoder.write(chunk);
      });
    }
    child.on('error',e=>{reason=e.code==='ENOENT'?'Установите '+spec.bin+' или проверьте PATH':e.message;});
    child.on('close',code=>{
      clearTimeout(timer);signal.removeEventListener('abort',abort);
      if(reason)reject(Error(reason));else resolve({code,stdout,stderr});
    });
  });
}
module.exports={family,discover,plan,coverageFiles,outcome,execute,hash,nearest,platformSpec};

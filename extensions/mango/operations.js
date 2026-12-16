'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {escape}=require('./tool-view');
const row=(action,id,label)=>'<button data-do="'+action+'" data-id="'+id+'">'+label+'</button>';
const validNamespace=s=>typeof s==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s);
const validHost=s=>typeof s==='string'&&s.length<=240&&/^(?:[\w.][\w.-]*@)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s);
async function invoke(bin,args){
  try{
    const {stdout,stderr}=await promisify(execFile)(bin,args,{windowsHide:true,timeout:22000,maxBuffer:4*1024*1024,encoding:'utf8'});
    return args.includes('logs')?stdout+stderr:stdout.trim();
  }catch(e){
    if(e.code==='ENOENT')throw Error('Установите '+bin+' и проверьте PATH');
    throw Error('Команда '+bin+' не выполнена. Проверьте выбранное окружение и права доступа.');
  }
}
const lines=text=>text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
function containerCommand(context,action,item) {
  if(!['start','stop','restart','logs'].includes(action)||!/^[a-f\d]{12,64}$/i.test(item?.ID||''))throw Error('Неизвестное действие или контейнер');
  return ['--context',context,action,...(action==='logs'?['--tail','160']:[]),item.ID];
}
async function docker(context,run=invoke){
  const args=['--context',context];
  const [a,b]=await Promise.all([
    run('docker',[...args,'ps','-a','--no-trunc','--format','{{json .}}']),
    run('docker',[...args,'image','ls','--format','{{json .}}'])
  ]);
  return {containers:lines(a),images:lines(b)};
}
async function cluster(context,namespace,run=invoke){
  if(!validNamespace(namespace)||!context||context.startsWith('-'))throw Error('Нужны действующие контекст и пространство имён');
  const args=['--context',context,'--namespace',namespace,'--request-timeout=12s'];
  const groups=await Promise.all(['deployments','pods','services'].map(async kind=>{
    const list=JSON.parse(await run('kubectl',[...args,'get',kind,'-o','json']));
    return list.items.map(item=>{
      const name=item.metadata.name;
      if(kind==='deployments'){
        const ready=item.status?.readyReplicas??0,total=item.spec.replicas??1;
        return {kind,name,detail:(total===0?'Остановлено':'Готово '+ready+' / '+total)+' · Обновлено '+(item.status?.updatedReplicas??0)};
      }
      if(kind==='pods'){
        const states=item.status?.containerStatuses||[];
        return {kind,name,detail:[item.status?.phase||'—','Готово '+states.filter(s=>s.ready).length+' / '+item.spec.containers.length,
          'Перезапуски '+states.reduce((sum,s)=>sum+s.restartCount,0)].join(' · ')};
      }
      return {kind,name,detail:[item.spec.type,...(item.spec.ports||[]).map(s=>s.port+'/'+s.protocol)].join(' · ')};
    });
  }));
  return groups.flat();
}
function register(v,context,view,a){
  const trust=()=>{if(!v.workspace.isTrusted)throw Error('Откройте доверенную рабочую область');};
  async function dockerPanel(){
    trust();
    const ctx=await invoke('docker',['context','show']);
    if(!ctx||ctx.startsWith('-'))throw Error('Не выбран контекст Docker');
    async function refresh(){
      const {containers,images}=await docker(ctx);
      const cards=containers.map((c,i)=>'<article><h2>'+escape(c.Names)+'</h2><small>'+escape(c.Image)+'</small><p>'+escape(c.Status)+'</p><div class="controls">'+
        (c.State==='running'?row('restart',i,'Перезапуск')+row('stop',i,'Остановить'):row('start',i,'Запустить'))+row('logs',i,'Журнал')+'</div></article>').join('');
      const table='<div class="scroll"><table><thead><tr><th>Репозиторий</th><th>Тег</th><th>Размер</th></tr></thead><tbody>'+
        images.map(x=>'<tr><td>'+escape(x.Repository)+'</td><td>'+escape(x.Tag)+'</td><td>'+escape(x.Size)+'</td></tr>').join('')+'</tbody></table></div>';
      view.show('docker','Docker','Контекст '+ctx,['refresh'],'<h2>Контейнеры · '+containers.length+'</h2><div class="cards">'+(cards||'<p>Контейнеров нет</p>')+'</div><h2>Образы · '+images.length+'</h2>'+table,async(action,id)=>{
        trust();if(action==='refresh')return refresh();
        const c=containers[id],args=containerCommand(ctx,action,c);
        if(action==='logs')return log('Docker · '+c.Names,await invoke('docker',args));
        const verb={start:'Запустить',stop:'Остановить',restart:'Перезапустить'}[action];
        if(await v.window.showWarningMessage(verb+' контейнер «'+c.Names+'» в окружении «'+ctx+'»?',{modal:true},verb)!==verb)return;
        trust();await invoke('docker',args);await refresh();
      });
    }
    return refresh();
  }
  function log(title,text){
    const clean=a.core().redact(text.slice(-100000),[a.key]);
    view.show('logs',title,'Последние 160 строк',[],'<pre>'+escape(clean)+'</pre>',()=>{});
  }
  async function kubePanel(){
    trust();
    const ctx=await invoke('kubectl',['config','current-context']);
    let ns=await invoke('kubectl',['config','view','--minify','-o','jsonpath={..namespace}'])||'default';
    async function refresh(){
      const data=await cluster(ctx,ns);
      const labels={deployments:'Развёртывания',pods:'Поды',services:'Сервисы'};
      const html=Object.keys(labels).map(kind=>'<h2>'+labels[kind]+'</h2><div class="cards">'+(data.map((x,i)=>x.kind!==kind?'':'<article><strong>'+escape(x.name)+'</strong><p>'+escape(x.detail)+'</p>'+
        (kind==='pods'?row('logs',i,'Журнал'):'')+'</article>').join('')||'<p>Нет ресурсов</p>')+'</div>').join('');
      const rendered=ns;
      view.show('kubernetes','Kubernetes',ctx+' · '+ns+' · Только просмотр',['refresh','namespace'],html,async(action,id)=>{
        trust();
        if(action==='logs'){
          const pod=data[id];
          if(pod?.kind!=='pods'||!/^[a-z0-9][a-z0-9.-]*$/.test(pod.name))return;
          return log('Kubernetes · '+pod.name,await invoke('kubectl',['--context',ctx,'--namespace',rendered,'--request-timeout=12s','logs',pod.name,'--all-containers=true','--tail=160']));
        }
        if(action==='namespace'){
          const next=await v.window.showInputBox({title:'Пространство имён · '+ctx,value:ns,validateInput:x=>validNamespace(x)?undefined:'Проверьте имя'});
          if(!next)return;
          ns=next;
        }
        await refresh();
      });
    }
    return refresh();
  }
  async function remote(){
    trust();
    const options=[{label:'Открыть терминал SSH',detail:'Использовать настройки системного клиента OpenSSH'}];
    const commands=await v.commands.getCommands(true);
    for(const cmd of ['openremotessh.openEmptyWindow','opensshremotes.openEmptyWindow','opensshremotes.openEmptyWindowInCurrentWindow']){
      if(commands.includes(cmd)){options.unshift({label:'Открыть удалённый проект',cmd});break;}
    }
    if(options.length===1)options.push({label:'Настроить расширение для удалённого проекта',cmd:'mango.tools.catalog'});
    const selected=await v.window.showQuickPick(options,{title:'Удалённая разработка'});
    if(!selected)return;
    if(selected.cmd)return v.commands.executeCommand(selected.cmd);
    const host=await v.window.showInputBox({title:'SSH · Имя узла из конфигурации или пользователь@узел',validateInput:x=>validHost(x)?undefined:'Введите один узел без параметров запуска'});
    if(!validHost(host))return;
    trust();
    v.window.createTerminal({name:'SSH · '+host,shellPath:'ssh',shellArgs:[host]}).show();
  }
  return {docker:dockerPanel,kubernetes:kubePanel,remote};
}
module.exports={register,invoke,docker,cluster,containerCommand,validNamespace,validHost};

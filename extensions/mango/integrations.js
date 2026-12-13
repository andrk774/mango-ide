'use strict';
const catalog=[
 {id:'github',label:'GitHub',capabilities:['open_repository','read_pull_requests'],description:'Чтение PR через GitHub OAuth; публикация этим адаптером не выполняется.'},
 {id:'gitea',label:'Mango Code / Gitea',capabilities:['read_tasks','create_task'],description:'Чтение задач и отдельное разрешение создания. Каждая отправка показывает бюджет и commit.'},
 {id:'cline',label:'Cline',capabilities:['open_assistant'],description:'Запуск установленного расширения. Его разрешения и ключи настраиваются внутри Cline.'},
 {id:'mcp',label:'Mango Code MCP',capabilities:['read_tasks','export_context'],description:'Только чтение доступных аккаунту проектов, задач и контекста. Запись и команды не предоставляются.'}
];
class Registry{
 constructor(grants={}){this.grants=grants;this.adapters=new Map();}
 register(id,adapter){if(!catalog.some(c=>c.id===id)||this.adapters.has(id))throw Error('Неизвестная или повторная интеграция');this.adapters.set(id,adapter);}
 async call(id,capability,...args){const spec=catalog.find(c=>c.id===id);if(!spec?.capabilities.includes(capability)||!this.grants[id]?.includes(capability))throw Error('Возможность интеграции не разрешена');const adapter=this.adapters.get(id);if(typeof adapter?.[capability]!=='function')throw Error('Адаптер недоступен');return adapter[capability](...args);}
}
async function permit(v,store,id,capability){
 const spec=catalog.find(c=>c.id===id);if(!spec?.capabilities.includes(capability))throw Error('Неизвестная возможность');
 const current=(await store.read()).integrationGrants||{};if(current[id]?.includes(capability))return;
 if(await v.window.showWarningMessage(spec.label+': '+spec.description+'\nРазрешение: '+capability,{modal:true},'Разрешить для проекта')!=='Разрешить для проекта')throw Error('Интеграция не разрешена');
 await store.update(s=>{s.integrationGrants??={};s.integrationGrants[id]=[...new Set([...(s.integrationGrants[id]||[]),capability])];});
}
async function github(v,root){
 const info=await require('./project-git').identity(root);if(!info.repo)throw Error('Не удалось определить репозиторий origin');
 const remote=await require('./project-git').git(root,['remote','get-url','origin']);if(!/^(?:https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+(?:\.git)?\s*$/.test(remote))throw Error('origin должен указывать на github.com');
 const session=await v.authentication.getSession('github',['repo'],{createIfNone:true});
 const response=await fetch('https://api.github.com/repos/'+info.repo+'/pulls?state=open&per_page=30',{headers:{Authorization:'Bearer '+session.accessToken,Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('GitHub: HTTP '+response.status);let size=0,chunks=[];for await(const part of response.body){size+=part.length;if(size>1024*1024)throw Error('Ответ GitHub слишком большой');chunks.push(part);}const prs=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const selected=await v.window.showQuickPick(prs.map(p=>({label:'#'+p.number+' '+p.title,url:p.html_url})),{title:'Открытые PR: '+info.repo});if(selected){const u=new URL(selected.url);if(u.origin!=='https://github.com'||!u.pathname.startsWith('/'+info.repo+'/pull/'))throw Error('Некорректная ссылка PR');await v.env.openExternal(v.Uri.parse(u.href));}
}
async function open(v,context,assistant,store){
 const state=await store.read(),choice=await v.window.showQuickPick([...catalog.map(c=>({label:c.label,description:(state.integrationGrants?.[c.id]||[]).join(', ')||'Разрешения не выданы',spec:c})),{label:'Отозвать разрешения проекта',revoke:true}],{title:'Интеграции и доступ'});if(!choice)return;
 if(choice.revoke){await store.update(s=>{s.integrationGrants={};});return;}
 const spec=choice.spec;
 if(spec.id==='github'){await permit(v,store,'github','read_pull_requests');return github(v,assistant.root());}
 if(spec.id==='gitea')return require('./mango-code').open(v,context,assistant,store);
 if(spec.id==='cline'){await permit(v,store,'cline','open_assistant');const installed=v.extensions.getExtension('saoudrizwan.claude-dev');if(!installed)throw Error('Сначала установите Cline через каталог расширений');await installed.activate();return v.commands.executeCommand('claude-dev.SidebarProvider.focus');}
 await permit(v,store,'mcp','export_context');
 const doc=await v.workspace.openTextDocument({language:'json',content:JSON.stringify({mcpServers:{'mango-code':{command:'python',args:['/path/to/mango-code/scripts/mcp_mango_code.py'],env:{MANGO_CODE_URL:'https://your-mango-code.example',MANGO_CODE_TOKEN:'SET_IN_CLIENT_SECRET_STORE'}}},permissions:{tools:['mango_repositories','mango_tasks','mango_task','mango_task_handoff'],writes:false,commands:false}},null,2)});
 await v.window.showTextDocument(doc,{preview:false});await v.window.showInformationMessage('Шаблон подключения открыт. Укажите путь к установленному Mango Code; токен храните в защищённых настройках клиента. Внешний клиент управляет своими разрешениями.');
}
module.exports={catalog,Registry,permit,open};

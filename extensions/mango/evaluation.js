'use strict';
const crypto=require('node:crypto');
async function prepare(workspace,{id,prompt,editable,tests,command,runtime='python',sourceSha}){
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||!prompt?.trim()||prompt.length>8000||!editable?.length||!tests?.length||editable.some(p=>tests.includes(p)))throw Error('Укажите задачу, изменяемые файлы и отдельные неизменяемые тесты');
 if(!Array.isArray(command)||!command.length||command.length>32||command.some(x=>typeof x!=='string'||!x)||!['python','node','go'].includes(runtime))throw Error('Нужны среда и команда проверки');
 const names=await workspace.list();if(names.length>512)throw Error('Проект больше 512 файлов; подготовьте отдельную воспроизводимую фикстуру');
 const files={},omitted=[];let size=0;for(const name of names){let item;try{item=await workspace.read(name);}catch{omitted.push(name);continue;}size+=Buffer.byteLength(item.text);if(size>8*1024*1024)throw Error('Снимок больше 8 МиБ');files[name]=item.text;}
 for(const name of [...editable,...tests])if(!Object.hasOwn(files,name))throw Error('Файл не включён в снимок: '+name);
 return {version:1,base_commit:sourceSha,snapshot_sha256:crypto.createHash('sha256').update(JSON.stringify(Object.entries(files).sort(([a],[b])=>Buffer.compare(Buffer.from(a),Buffer.from(b))))).digest('hex'),omitted,cases:[{id,prompt,files,editable,context_files:[...new Set([...editable,...tests])],command,runtime}]};
}
async function open(v,w,a){
 const mode=await v.window.showQuickPick(['Подготовить сравнение на текущем проекте','Открыть отчёт сравнения'],{title:'Одинаковые задачи для разных моделей'});if(!mode)return;
 if(mode==='Открыть отчёт сравнения'){const selected=await v.window.showOpenDialog({filters:{'JSON':['json']},canSelectMany:false});if(selected?.[0])return v.window.showTextDocument(await v.workspace.openTextDocument(selected[0]));return;}
 const editable=await w.chooseFiles('Файлы, которые модели разрешено менять',24);if(!editable)return;
 const tests=await w.chooseFiles('Неизменяемые тесты, одинаковые для всех моделей',24);if(!tests)return;
 const prompt=await v.window.showInputBox({title:'Реальная задача для сравнения',ignoreFocusOut:true});if(!prompt)return;
 const runtime=await v.window.showQuickPick(['python','node','go'],{title:'Docker-среда проверки'});if(!runtime)return;
 const command=await v.window.showInputBox({title:'Команда тестов как JSON-массив',value:runtime==='python'?'["python","-m","pytest"]':runtime==='node'?'["npm","test"]':'["go","test","./..."]'});if(!command)return;
 const identity=await require('./project-git').identity(a.root());
 const value=await prepare(w.workspace(),{id:'project-task',prompt,editable,tests,command:JSON.parse(command),runtime,sourceSha:identity.source_sha});
 const file=await v.window.showSaveDialog({filters:{'Evaluation suite':['json']},saveLabel:'Сохранить снимок для сравнения'});if(!file)return;
 await v.workspace.fs.writeFile(file,Buffer.from(JSON.stringify(value,null,2)));
 await w.reportText('Набор сравнения подготовлен','Снимок и неизменяемые тесты сохранены. Пропущено бинарных, больших или исключённых файлов: '+value.omitted.length+'. Проверьте состав перед запуском. В Mango Code используйте evaluate_models.py --suite <файл> --models <модели> --budget <USD> --verify. Без --run API-вызовов нет. Рейтинг строится по выполненным тестам, стоимости и времени. Снимок может содержать исходники проекта; храните его как код проекта.');
}
module.exports={prepare,open};

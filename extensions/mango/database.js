'use strict';
const limit=500;
const local=host=>['127.0.0.1','::1','localhost'].includes(host);
function queryText(text) {
  const sql=String(text).trim().replace(/;\s*$/,'');
  if(sql.length>65536 || !/^(select|with)\s/i.test(sql) || /;|\0/.test(sql))
    throw Error('Выберите один запрос SELECT или WITH без внутренних точек с запятой');
  return 'SELECT * FROM (\n'+sql+'\n) AS mango_preview LIMIT '+(limit+1);
}
function cell(value) {
  if(value==null)return null;
  if(value instanceof Uint8Array)return '['+value.byteLength+' байт]';
  if(value instanceof Date)return value.toISOString();
  const s=typeof value==='object'?JSON.stringify(value,(_,v)=>typeof v==='bigint'?String(v):v):String(value);
  return s.length>2048?s.slice(0,2048)+'…':s;
}
function result(fields,values){
  let bytes=0;
  const columns=fields.slice(0,128).map(cell),rows=[];
  for(const row of values.slice(0,limit)){
    const cells=row.slice(0,128).map(cell);
    bytes+=Buffer.byteLength(JSON.stringify(cells));
    if(bytes>2*1024*1024)break;
    rows.push(cells);
  }
  return {columns,rows,truncated:fields.length>columns.length||values.length>rows.length};
}
function identifier(value,dialect){
  const q=dialect==='mysql'?'`':'"';
  return q+value.replaceAll(q,q+q)+q;
}
function selectTable(item,dialect) {
  return 'SELECT * FROM '+[item.schema,item.name].filter(Boolean).map(k=>identifier(k,dialect)).join('.')+' LIMIT 100';
}
function schema(rows){
  const names=new Map();
  for(const [schema,name,column,type] of rows){
    const key=JSON.stringify([schema,name]);
    if(!names.has(key))names.set(key,{schema,name,columns:[]});
    names.get(key).columns.push({name:column,type});
  }
  return [...names.values()];
}
async function connect(options) {
  const {kind,host,port,user,password,database,filename}=options;
  if(kind==='sqlite'){
    // Isolate synchronous SQLite statements so even a long join cannot freeze the editor.
    const {fork}=require('node:child_process');
    const jobs=new Set();
    let closed=false;
    function request(sql){
      if(closed)return Promise.reject(Error('Подключение закрыто'));
      return new Promise((resolve,reject)=>{
        const job=fork(require.resolve('./sqlite-reader'),[],{execArgv:[],silent:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
        jobs.add(job);
        const timer=setTimeout(()=>finish(Error('Время запроса SQLite истекло')),15000);
        function finish(error,data){
          if(!jobs.delete(job))return;
          clearTimeout(timer);job.kill();
          if(error)reject(error);else resolve(data);
        }
        job.once('message',m=>finish(m.error?Error(m.error):null,m.data));
        job.once('error',finish);
        job.once('exit',()=>finish(Error('SQLite недоступен. Проверьте версию Node.js в редакторе.')));
        job.send({filename,sql});
      });
    }
    return {close:()=>{closed=true;for(const j of jobs)j.kill();},tables:()=>request().then(schema),query:async sql=>request(queryText(sql))};
  }
  if(!host||/[\s/\\@?#\0]/.test(host)||!Number.isInteger(port)||port<1||port>65535)throw Error('Проверьте адрес и порт');
  const tls=!local(host);
  if(kind==='redis'){
    const {createClient}=require('@redis/client');
    const client=createClient({username:user||undefined,password:password||undefined,
      socket:{host,port,tls,connectTimeout:7000,reconnectStrategy:false},commandsQueueMaxLength:1024});
    client.on('error',()=>{});
    await client.connect();
    return {close:()=>{if(client.isOpen)client.destroy();},query:async(pattern='*')=>{
      const keys=[];let cursor='0';
      for(let i=0;i<20;i++){
        const page=await client.scan(cursor,{MATCH:pattern||'*',COUNT:100});
        keys.push(...page.keys.slice(0,limit+1));cursor=String(page.cursor);
        if(keys.length>limit||cursor==='0')break;
      }
      const rows=await Promise.all(keys.slice(0,limit).map(async key=>[key,await client.type(key),await client.ttl(key)]));
      return {...result(['Ключ','Тип','TTL, с'],rows),truncated:cursor!=='0'||keys.length>limit};
    }};
  }
  let read,close;
  if(kind==='postgres'){
    const {Client}=require('pg');
    const client=new Client({host,port,user,password,database,ssl:tls?{rejectUnauthorized:true}:false,connectionTimeoutMillis:7000,statement_timeout:15000,application_name:'Mango IDE'});
    client.on('error',()=>{});
    await client.connect();
    close=()=>client.end();
    read=async sql=>{
      await client.query('BEGIN READ ONLY');
      try{
        const data=await client.query({text:sql,rowMode:'array',queryMode:'extended'});
        return [data.fields.map(f=>f.name),data.rows];
      }finally{await client.query('ROLLBACK');}
    };
  }else if(kind==='mysql'){
    const db=await require('mysql2/promise').createConnection({host,port,user,password,database,ssl:tls?{rejectUnauthorized:true,verifyIdentity:true}:undefined,
      connectTimeout:7000,rowsAsArray:true,multipleStatements:false,supportBigNumbers:true,bigNumberStrings:true,flags:['-LOCAL_FILES']});
    db.on('error',()=>{});
    close=()=>db.end();
    read=async sql=>{
      await db.query('START TRANSACTION READ ONLY');
      try{
        const [rows,meta]=await db.execute({sql,timeout:15000});
        return [meta.map(f=>f.name),rows];
      } finally{await db.rollback();}
    };
  }else throw Error('Неизвестный тип подключения');
  const filter=kind==='mysql'?'table_schema=DATABASE()':"table_schema NOT IN ('pg_catalog','information_schema') AND table_schema NOT LIKE 'pg_toast%'";
  return {close,tables:async()=>schema((await read('SELECT table_schema,table_name,column_name,data_type FROM information_schema.columns WHERE '+filter+' ORDER BY table_schema,table_name,ordinal_position LIMIT 10000'))[1]),
    query:async sql=>result(...await read(queryText(sql)))};
}
module.exports={connect,queryText,result,selectTable,local};

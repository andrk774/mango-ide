'use strict';
const {result}=require('./database');
process.once('message',({filename,sql})=>{
  let db;
  try{
    const {DatabaseSync}=require('node:sqlite');
    db=new DatabaseSync(filename,{readOnly:true,allowExtension:false});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    if(!sql){
      const rows=db.prepare("SELECT '' AS base,m.name AS tbl,c.name AS col,c.type FROM sqlite_schema AS m JOIN pragma_table_info(m.name) AS c WHERE m.type IN ('table','view') AND m.name NOT LIKE 'sqlite_%' ORDER BY m.name,c.cid LIMIT 10000").all();
      process.send({data:rows.map(row=>Object.values(row))});
    }else{
      const statement=db.prepare(sql);
      statement.setReturnArrays(true);
      statement.setReadBigInts(true);
      const values=statement.all();
      process.send({data:result(statement.columns().map(f=>f.name),values)});
    }
  }catch(e){
    process.send({error:e.message});
  }finally{db?.close();process.disconnect();}
});

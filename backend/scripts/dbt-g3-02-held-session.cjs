"use strict";
// Disposable connection only, no privileged operations.
const assert=require("node:assert/strict");
const {Client}=require("pg");
const {tenantConfig}=require("./dbt-g2-03d2-support.cjs");
const readline=require("node:readline");
async function main(){
 const c=new Client(tenantConfig("a","a"));
 const input=readline.createInterface({input:process.stdin,terminal:false});
 let timer;
 try{
  await c.connect();
  async function identity(){
   const r=await c.query("SELECT current_database() AS db,current_user AS login,session_user AS session_login,pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()");
   assert.equal(r.rowCount,1);
   const row=r.rows[0];
   assert.equal(row.db,"fmr_dbt_a_test");assert.equal(row.login,"fmr_dbt_a");assert.equal(row.session_login,row.login);
   assert.ok(row.started);return row;
  }
  const before=await identity();
  const command=new Promise((resolve,reject)=>{
   input.once("line",resolve);
   input.once("close",()=>reject(Error("control channel closed")));
   timer=setTimeout(()=>reject(Error("held-session verification deadline")),30000);
  });
  process.stdout.write("DBT_HELD_SESSION_READY\n");
  assert.equal(await command,"verify");
  assert.deepEqual(await identity(),before);
  assert.equal((await c.query("SELECT 1 AS ok")).rows[0].ok,1);
  const role=(await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(role,{rolcanlogin:false});
  process.stdout.write("DBT_HELD_SESSION_SURVIVED\n");
 }finally{clearTimeout(timer);input.close();process.stdin.pause();await c.end();}
}
main().catch(e=>{console.error("Held-session verification failed:",e.message);process.exitCode=1;});

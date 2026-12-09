"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Client,Pool}=require("pg");

function config(tenant,database){
 // Never load a URL, host, password or database name from application config.
 assert.equal(process.env.CI,"true","CI-only disposable service");
 assert.equal(process.env.RUN_DBT_03A_INTEGRATION,"1");
 assert.ok(!process.env.DATABASE_URL);
 assert.equal(process.env.db_host,"127.0.0.1");
 assert.equal(process.env.DB_HOST??process.env.db_host,"127.0.0.1");
 const port=Number(process.env.FMR_DBT_POSTGRES_PORT);
 assert.ok(Number.isInteger(port)&&port>1024&&port<=65535);
 assert.notEqual(port,Number(process.env.db_port||5432));
 assert.ok(["a","b"].includes(tenant));
 assert.ok(["a","b"].includes(database));
 return {host:"127.0.0.1",port,user:"fmr_dbt_"+tenant,password:"ci_only_dbt_"+tenant+"_password",
  database:"fmr_dbt_"+database+"_test",ssl:false,connectionTimeoutMillis:3000,
  statement_timeout:3000,query_timeout:5000,application_name:"fmr-dbt-03a-ci"};
}
async function use(tenant,work){
 const c=new Client(config(tenant,tenant));
 try{
  await c.connect();
  const identity=(await c.query("SELECT current_database() AS db,current_user AS role")).rows[0];
  assert.deepEqual(identity,{db:"fmr_dbt_"+tenant+"_test",role:"fmr_dbt_"+tenant});
  return await work(c);
 }finally{await c.end();}
}
const org=t=>t==="a"?"1":"2";
const other=t=>t==="a"?"b":"a";
async function scope(c,t){await c.query("SELECT set_config('fmr.organization_id',$1,true)",[org(t)]);}
const sqlstate=code=>e=>e.code===code;
const read=c=>c.query("SELECT record_id,organization_id,value FROM dbt_fixture.probes ORDER BY record_id");
async function transaction(c,work){
 await c.query("BEGIN");
 try{return await work(c);}finally{await c.query("ROLLBACK");}
}
test("DBT-03A separate database markers and duplicate membership IDs",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  assert.deepEqual((await c.query("SELECT environment,organization_id,locator_id,endpoint_id FROM dbt_fixture.identity_marker")).rows,
   [{environment:"test",organization_id:org(t),locator_id:"locator-"+t,endpoint_id:"endpoint-"+t}]);
  assert.deepEqual((await c.query("SELECT membership_id,organization_id,user_id,role,status,version FROM dbt_fixture.memberships")).rows,
   [{membership_id:"7",organization_id:org(t),user_id:3,role:"admin",status:"approved",version:"1"}]);
 });
});
test("DBT-03A each authenticated credential is denied CONNECT to the other database",async()=>{
 for(const t of ["a","b"]){
  const c=new Client(config(t,other(t)));
  try{await assert.rejects(c.connect(),sqlstate("42501"));}finally{await c.end();}
  await use(t,async own=>assert.equal((await own.query("SELECT 1 AS ok")).rows[0].ok,1));
 }
});
test("DBT-03A restricted login is not owner, superuser, bypass role or member of peer role",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const r=(await c.query("SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,rolcanlogin FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(r,{rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,rolreplication:false,rolinherit:false,rolcanlogin:true});
  const p=(await c.query("SELECT pg_has_role(current_user,$1,'MEMBER') AS peer, pg_has_role(current_user,'postgres','MEMBER') AS bootstrap, pg_get_userbyid(datdba)=current_user AS owner FROM pg_database WHERE datname=current_database()",["fmr_dbt_"+other(t)])).rows[0];
  assert.deepEqual(p,{peer:false,bootstrap:false,owner:false});
  await assert.rejects(c.query("SET ROLE postgres"),sqlstate("42501"));
  await assert.rejects(c.query("SET ROLE fmr_dbt_"+other(t)),sqlstate("42501"));
 });
});
test("DBT-03A runtime cannot alter marker, local membership, schema or bypass RLS",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  for(const sql of ["UPDATE dbt_fixture.identity_marker SET locator_id='forged'","DELETE FROM dbt_fixture.identity_marker",
   "UPDATE dbt_fixture.memberships SET role='Driver'","ALTER TABLE dbt_fixture.probes DISABLE ROW LEVEL SECURITY",
   "CREATE TABLE dbt_fixture.bad(id int)","CREATE TABLE public.bad(id int)","TRUNCATE dbt_fixture.probes"])
   await assert.rejects(c.query(sql),sqlstate("42501"));
  const r=(await c.query("SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner)=current_user AS owner FROM pg_class WHERE oid='dbt_fixture.probes'::regclass")).rows[0];
  assert.deepEqual(r,{relrowsecurity:true,relforcerowsecurity:true,owner:false});
 });
});
test("DBT-03A no scope or foreign scope reads nothing; own scope sees only local duplicate ID",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  assert.equal((await read(c)).rowCount,0);
  await transaction(c,async()=>{
   await scope(c,other(t));assert.equal((await read(c)).rowCount,0);
   assert.equal((await c.query("UPDATE dbt_fixture.probes SET value='foreign' WHERE record_id=1")).rowCount,0);
   await scope(c,t);
   assert.deepEqual((await read(c)).rows,[{record_id:"1",organization_id:org(t),value:"locator-"+t}]);
  });
 });
});
test("DBT-03A foreign organization writes denied even with forged scope",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  await transaction(c,async()=>{
   await scope(c,t);
   await assert.rejects(c.query("INSERT INTO dbt_fixture.probes VALUES (2,$1,'bad')",[org(other(t))]),e=>["42501","23514"].includes(e.code));
  });
  await transaction(c,async()=>{
   await scope(c,other(t));
   await assert.rejects(c.query("INSERT INTO dbt_fixture.probes VALUES (2,$1,'bad')",[org(other(t))]),sqlstate("23514"));
  });
 });
});
test("DBT-03A parallel writes with duplicate record IDs commit independently and restore fixture",async()=>{
 async function change(t,value){
  await use(t,async c=>{await c.query("BEGIN");await scope(c,t);
   assert.equal((await c.query("UPDATE dbt_fixture.probes SET value=$1 WHERE record_id=1",[value])).rowCount,1);
   assert.equal((await c.query("COMMIT")).command,"COMMIT");});
 }
 try{
  await Promise.all([change("a","changed-a"),change("b","changed-b")]);
  await Promise.all(["a","b"].map(t=>use(t,c=>transaction(c,async()=>{
   await scope(c,t);assert.equal((await read(c)).rows[0].value,"changed-"+t);
  }))));
 }finally{await Promise.all([change("a","locator-a"),change("b","locator-b")]);}
});
test("DBT-03A rollback and read-only enforcement preserve data",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  await transaction(c,async()=>{await scope(c,t);await c.query("UPDATE dbt_fixture.probes SET value='rolled-back' WHERE record_id=1");});
  await c.query("BEGIN READ ONLY");
  try{await scope(c,t);assert.equal((await read(c)).rows[0].value,"locator-"+t);
   await assert.rejects(c.query("UPDATE dbt_fixture.probes SET value='bad'"),sqlstate("25006"));
  }finally{await c.query("ROLLBACK");}
  await transaction(c,async()=>{await scope(c,t);assert.equal((await read(c)).rows[0].value,"locator-"+t);});
 });
});
test("DBT-03A same pooled connection resets transaction-local scope after commit and rollback",async()=>{
 const pool=new Pool({...config("a","a"),max:1});
 try{
  let pid;
  for(const end of ["COMMIT","ROLLBACK"]){
   const c=await pool.connect();
   try{
    const before=(await c.query("SELECT pg_backend_pid() AS pid,NULLIF(current_setting('fmr.organization_id',true),'') AS scope")).rows[0];
    if(pid!==undefined)assert.equal(before.pid,pid);pid=before.pid;assert.equal(before.scope,null);
    await c.query("BEGIN");await scope(c,"a");assert.equal((await read(c)).rowCount,1);await c.query(end);
   }finally{c.release();}
  }
  const after=(await pool.query("SELECT pg_backend_pid() AS pid,NULLIF(current_setting('fmr.organization_id',true),'') AS scope")).rows[0];
  assert.deepEqual(after,{pid,scope:null});assert.equal((await pool.query("SELECT * FROM dbt_fixture.probes")).rowCount,0);
 }finally{await pool.end();}
});
test("DBT-03A PostgreSQL statement deadline cancels work and rollback restores usable client",async()=>{
 await use("a",async c=>{
  await transaction(c,async()=>{
   await c.query("SET LOCAL statement_timeout='50ms'");
   await assert.rejects(c.query("SELECT pg_sleep(1)"),sqlstate("57014"));
  });
  assert.equal((await c.query("SELECT 1 AS ok")).rows[0].ok,1);
 });
});

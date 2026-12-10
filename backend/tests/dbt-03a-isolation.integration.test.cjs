"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Client,Pool}=require("pg");
const {existsSync}=require("node:fs");
const {resolve}=require("node:path");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");

function config(tenant,database){
 // Never load a URL, host, password or database name from application config.
 assert.equal(process.env.CI,"true","CI-only disposable service");
 assert.equal(existsSync(resolve(__dirname,"../../.env")),false,"owner environment file must not exist");
 assert.equal(existsSync(resolve(__dirname,"../.env")),false,"backend environment file must not exist");
 for(const key of Object.keys(process.env))assert.ok(["PATH","CI","db_host","db_port","FMR_DBT_POSTGRES_PORT","FMR_DBT_WITNESS_PORT","RUN_DBT_03A_INTEGRATION","NODE_TEST_CONTEXT","NODE_TEST_WORKER_ID"].includes(key),"unexpected runtime environment variable: "+key);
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
  await use(t,async own=>assert.equal((await own.query("SELECT 1 AS ok")).rows[0].ok,1));
  const c=new Client(config(t,other(t)));
  try{
   let failure;
   try{await c.connect();}catch(error){failure=error;}
   if(!failure)assert.fail("DBT_CONNECT_DENIAL_VIOLATION "+t+"->"+other(t));
   assert.equal(failure.code,"42501","expected PostgreSQL CONNECT permission denial");
   assert.match(failure.message,/permission denied for database/);
  }finally{await c.end();}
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

test("DBT-03A PUBLIC database ACL denies CONNECT and TEMP, only own login can connect",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const rows=(await c.query("SELECT datname,has_database_privilege(current_user,oid,'CONNECT') AS connect,has_database_privilege(current_user,oid,'TEMP') AS temp,has_database_privilege(current_user,oid,'CREATE') AS create_priv,(has_database_privilege('public',oid,'CONNECT') OR has_database_privilege('public',oid,'TEMP') OR has_database_privilege('public',oid,'CREATE')) AS public_access FROM pg_database WHERE datname IN ('postgres','template1','fmr_dbt_a_test','fmr_dbt_b_test','fmr_dbt_registry_test') ORDER BY datname")).rows;
  assert.equal(rows.length,5);
  for(const r of rows)assert.deepEqual(r,{datname:r.datname,connect:r.datname==="fmr_dbt_"+t+"_test",temp:false,create_priv:false,public_access:false});
  await assert.rejects(c.query("CREATE TEMP TABLE dbt_bad(id int)"),sqlstate("42501"));
 });
});
test("DBT-03A public schema denies both usage and creation and protects sentinel reads",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const row=(await c.query("SELECT has_schema_privilege(current_user,oid,'USAGE') AS usage,has_schema_privilege(current_user,oid,'CREATE') AS create_priv,(has_schema_privilege('public',oid,'USAGE') OR has_schema_privilege('public',oid,'CREATE')) AS public_access FROM pg_namespace WHERE nspname='public'")).rows[0];
  if(row.create_priv)assert.fail("DBT_SCHEMA_CREATE_VIOLATION "+t);
  assert.deepEqual(row,{usage:false,create_priv:false,public_access:false});
  await assert.rejects(c.query("SELECT * FROM public.dbt_public_sentinel"),sqlstate("42501"));
  await assert.rejects(c.query("CREATE TABLE public.dbt_bad(id int)"),sqlstate("42501"));
 });
});
test("DBT-03A runtime has no direct or transitive parent role membership",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const parents=(await c.query("SELECT rolname,pg_has_role(current_user,oid,'MEMBER') AS member,pg_has_role(current_user,oid,'USAGE') AS inherit_path,pg_has_role(current_user,oid,'SET') AS set_path FROM pg_roles WHERE rolname<>current_user AND (pg_has_role(current_user,oid,'MEMBER') OR pg_has_role(current_user,oid,'USAGE') OR pg_has_role(current_user,oid,'SET')) ORDER BY rolname")).rows;
  assert.deepEqual(parents,[]);
  assert.equal((await c.query("SELECT session_user=current_user AS same_role")).rows[0].same_role,true);
 });
});
test("DBT-03A catalog visibility deliberately exposes only synthetic names and masked credentials",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  assert.deepEqual((await c.query("SELECT datname FROM pg_database ORDER BY datname")).rows.map(r=>r.datname),["fmr_dbt_a_test","fmr_dbt_b_test","fmr_dbt_registry_test","postgres","template0","template1"]);
  const roles=(await c.query("SELECT rolname,rolpassword FROM pg_roles ORDER BY rolname")).rows;
  const allowed=["fmr_dbt_a","fmr_dbt_b","fmr_dbt_lock_a","fmr_dbt_lock_b","fmr_dbt_registry_owner","fmr_dbt_registry_reader","fmr_dbt_registry_writer","postgres","pg_checkpoint","pg_create_subscription","pg_database_owner","pg_execute_server_program","pg_monitor","pg_read_all_data","pg_read_all_settings","pg_read_all_stats","pg_read_server_files","pg_signal_backend","pg_stat_scan_tables","pg_use_reserved_connections","pg_write_all_data","pg_write_server_files"].sort();
  assert.deepEqual(roles.map(r=>r.rolname).sort(),allowed);
  assert.ok(roles.every(r=>r.rolpassword==="********"||r.rolpassword===null));
  await assert.rejects(c.query("SELECT rolpassword FROM pg_authid"),sqlstate("42501"));
  const descriptions=(await c.query("SELECT objoid,description FROM pg_shdescription WHERE (classoid='pg_database'::regclass AND objoid IN (SELECT oid FROM pg_database WHERE datname IN ('fmr_dbt_a_test','fmr_dbt_b_test','fmr_dbt_registry_test'))) OR (classoid='pg_authid'::regclass AND objoid IN (SELECT oid FROM pg_roles WHERE rolname IN ('fmr_dbt_a','fmr_dbt_b','fmr_dbt_registry_reader','fmr_dbt_registry_writer','fmr_dbt_registry_owner')))")).rows;
  assert.deepEqual(descriptions,[]);
 });
});
test("DBT-03A active peer query text hidden in pg_stat_activity and pg_stat_get_activity",async()=>{
 for(const t of ["a","b"])await use(t,async viewer=>use(other(t),async peer=>use(other(t),async witness=>{
  const sentinel="dbt-peer-"+randomUUID(),pid=(await peer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  // Witness holds a database-local advisory lock; peer stays active until released.
  await witness.query("SELECT pg_advisory_lock(83003)");
  const pending=peer.query("SELECT pg_advisory_lock(83003) /* "+sentinel+" */");
  // Attach rejection handler immediately; never leave a detached query.
  const settled=pending.then(()=>({ok:true}),error=>({ok:false,error}));
  async function active(){
   const row=(await witness.query("SELECT state,query,wait_event_type FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];
   return row?.state==="active"&&row.query?.includes(sentinel)&&row.wait_event_type==="Lock";
  }
  try{
   const deadline=Date.now()+1800;
   while(!(await active())){assert.ok(Date.now()<deadline,"peer query never became active");await delay(20);}
   for(const sql of ["SELECT query FROM pg_stat_activity WHERE pid=$1","SELECT query FROM pg_stat_get_activity($1::integer)"]){
    const rows=(await viewer.query(sql,[pid])).rows;
    assert.equal(rows.length,1);
    assert.ok(rows[0].query===null||rows[0].query==="<insufficient privilege>","active peer query text must be redacted");
   }
   assert.equal(await active(),true,"peer query must remain active during inspection");
   assert.equal((await viewer.query("SELECT count(*)::int AS n FROM pg_extension WHERE extname='pg_stat_statements'")).rows[0].n,0);
  }finally{
   await witness.query("SELECT pg_advisory_unlock(83003)");
   const result=await settled;
   if(!result.ok)throw result.error;
   await peer.query("SELECT pg_advisory_unlock(83003)");
  }
 })));
});
test("DBT-03A owner default privileges cannot grant future fixture objects to PUBLIC or runtime",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const rows=(await c.query("SELECT pg_get_userbyid(d.defaclrole) AS owner,d.defaclnamespace::int AS namespace,d.defaclobjtype AS kind,x.grantee=d.defaclrole AS owner_only FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) x ORDER BY kind")).rows;
  assert.ok(rows.length>0);
  assert.ok(rows.every(r=>r.owner==="postgres"&&r.namespace===0&&["f","T"].includes(r.kind)&&r.owner_only));
  assert.deepEqual([...new Set(rows.map(r=>r.kind))].sort(),["T","f"]);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_default_acl WHERE defaclrole<>(SELECT oid FROM pg_roles WHERE rolname='postgres') OR defaclnamespace<>0 OR defaclobjtype NOT IN ('f','T')")).rows[0].n,0);
 });
});
test("DBT-03A no inherited role/database defaults or contaminated fresh tenant context",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const settings=(await c.query("SELECT setconfig FROM pg_db_role_setting WHERE (setdatabase=0 OR setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())) AND (setrole=0 OR setrole=(SELECT oid FROM pg_roles WHERE rolname=current_user))")).rows;
  assert.deepEqual(settings,[]);
  const state=(await c.query("SELECT current_user=session_user AS same_role,current_setting('row_security') AS rls,current_setting('search_path') AS path,NULLIF(current_setting('fmr.organization_id',true),'') AS org,NULLIF(current_setting('fmr.membership_id',true),'') AS membership")).rows[0];
  assert.deepEqual(state,{same_role:true,rls:"on",path:'"$user", public',org:null,membership:null});
  // Marker remains provisioner-owned and independent of session GUCs.
  await transaction(c,async()=>{
   await scope(c,other(t));
   await c.query("SELECT set_config('fmr.membership_id','99',true)");
   assert.equal((await c.query("SELECT organization_id FROM dbt_fixture.identity_marker")).rows[0].organization_id,org(t));
   assert.equal((await read(c)).rowCount,0);
  });
 });
});

const {createFixture:fixtureB1}=require("./support/dbt-03b1-pg-adapter.cjs");
const routeDenied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&!e.cause;
async function withB1(options,work){
 const f=await fixtureB1(config,options);
 try{return await work(f);}finally{await f.close();}
}
async function probeValue(t){
 return use(t,c=>transaction(c,async()=>{await scope(c,t);return (await read(c)).rows[0].value;}));
}
async function restoreProbe(t){
 await use(t,async c=>{
  await c.query("BEGIN");await scope(c,t);
  assert.equal((await c.query("UPDATE dbt_fixture.probes SET value=$1 WHERE record_id=1",["locator-"+t])).rowCount,1);
  await c.query("COMMIT");
 });
}
test("DBT-03B1 real transaction runner commits in both tenant databases with same-client identity and locks",async()=>{
 try{
  await withB1({},async f=>{
   assert.deepEqual(await Promise.all([f.execute("1"),f.execute("2")]),["committed","committed"]);
   for(const org of ["1","2"]){
    const observations=f.events.filter(e=>e.startsWith("observe:"+org+":"));
    assert.equal(observations.length,3);
    assert.equal(new Set(observations).size,1);
    assert.ok(f.events.includes(observations[0].replace("observe:","write:")));
   }
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.deepEqual(await Promise.all([probeValue("a"),probeValue("b")]),["dbt-03b1-committed","dbt-03b1-committed"]);
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});
test("DBT-03B1 real write rolls back on final synthetic control revocation",async()=>{
 await withB1({revokeAfterWrite:"1"},async f=>{
  await assert.rejects(f.execute("1"),routeDenied);
  assert.ok(f.events.some(e=>e.startsWith("write:1:")));
  assert.equal(await probeValue("a"),"locator-a");
  assert.equal(await probeValue("b"),"locator-b");
  assert.equal(f.poolManager.snapshot().leases,0);
 });
});
test("DBT-03B1 mismatched actual database credentials deny before business write",async()=>{
 await withB1({misroute:"a"},async f=>{
  await assert.rejects(f.execute("1"),routeDenied);
  assert.equal(f.events.length,0);
  assert.deepEqual(await Promise.all([probeValue("a"),probeValue("b")]),["locator-a","locator-b"]);
 });
});
test("DBT-03B1 real authentication failure for tenant B cannot fall back to A",async()=>{
 try{
  await withB1({badPassword:"b"},async f=>{
   await assert.rejects(f.execute("2"),routeDenied);
   assert.equal(f.events.length,0);
   assert.equal(await f.execute("1"),"committed");
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"locator-b");
  });
 }finally{await restoreProbe("a");}
});
test("DBT-03B1 unsupported read probe fails closed rather than weakening authority locking",async()=>{
 await withB1({},async f=>{
  await assert.rejects(f.execute("1","admin-read-probe"),routeDenied);
  assert.deepEqual(f.events,[]);
  assert.equal(await probeValue("a"),"locator-a");
 });
});
test("DBT-03B1 lock function uses separate nonlogin non-superuser owner without runtime membership",async()=>{
 for(const t of ["a","b"])await use(t,async c=>{
  const r=(await c.query("SELECT p.prosecdef, p.proconfig, owner.rolname, owner.rolcanlogin, owner.rolsuper, owner.rolbypassrls, owner.rolcreaterole, owner.rolcreatedb, has_function_privilege('public',p.oid,'EXECUTE') AS public_execute, has_function_privilege(current_user,p.oid,'EXECUTE') AS runtime_execute, pg_has_role(current_user,owner.oid,'MEMBER') AS member, pg_has_role(current_user,owner.oid,'SET') AS set_path FROM pg_proc p JOIN pg_roles owner ON owner.oid=p.proowner WHERE p.oid='dbt_fixture.lock_membership(bigint)'::regprocedure")).rows[0];
  assert.deepEqual(r,{prosecdef:true,proconfig:["search_path=pg_catalog"],rolname:"fmr_dbt_lock_"+t,rolcanlogin:false,rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,public_execute:false,runtime_execute:true,member:false,set_path:false});
  await assert.rejects(c.query("UPDATE dbt_fixture.memberships SET membership_id=8"),sqlstate("42501"));
  await transaction(c,async()=>{
   const result=await c.query("SELECT * FROM dbt_fixture.lock_membership(7)");
   assert.equal(result.rows[0].organization_id,org(t));
   assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_locks WHERE pid=pg_backend_pid() AND relation='dbt_fixture.memberships'::regclass AND mode='RowShareLock' AND granted")).rows[0].n,1);
  });
 });
});
test("DBT-03B1 per-role connection cap denies fourth login, peer remains available and released slot recovers",async()=>{
 for(const t of ["a","b"]){
  const opened=[];
  try{
   for(let i=0;i<3;i++){
    const c=new Client(config(t,t));opened.push(c);await c.connect();
   }
   const limit=(await opened[0].query("SELECT rolconnlimit FROM pg_roles WHERE rolname=current_user")).rows[0].rolconnlimit;
   assert.equal(limit,3);
   const deniedClient=new Client(config(t,t));
   try{await assert.rejects(deniedClient.connect(),e=>e.code==="53300"&&/too many connections for role/.test(e.message));}finally{await deniedClient.end();}
   await use(other(t),async c=>assert.equal((await c.query("SELECT 1 AS ok")).rows[0].ok,1));
   await opened.pop().end();
   await use(t,async c=>assert.equal((await c.query("SELECT 1 AS ok")).rows[0].ok,1));
  }finally{await Promise.all(opened.map(c=>c.end()));}
 }
});

async function untilB2(predicate,message){
 const end=Date.now()+2500;
 while(!(await predicate())){
  assert.ok(Date.now()<end,message);
  await delay(15);
 }
}
function lastWritePidB2(f,organization){
 const write=f.events.filter(e=>e.startsWith("write:"+organization+":")).at(-1);
 assert.ok(write,"expected real probe write");
 return Number(write.split(":").at(-1));
}
async function backendExistsB2(t,pid){
 return use(t,async c=>(await c.query(
  "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND datname=current_database() AND usename=current_user) AS present",[pid]
 )).rows[0].present);
}
test("DBT-03B2A real runner reuses only its own clean pooled backend across sequential transactions",async()=>{
 let now=0;
 try{
  await withB1({clock:()=>now},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1");
   assert.equal(await f.execute("2"),"committed");
   const b=lastWritePidB2(f,"2");
   assert.notEqual(a,b);
   assert.equal(f.livePools.length,2);
   for(let i=0;i<2;i++){
    now+=100;
    assert.equal(await f.execute("1"),"committed");
    assert.equal(lastWritePidB2(f,"1"),a);
    assert.equal(await f.execute("2"),"committed");
    assert.equal(lastWritePidB2(f,"2"),b);
   }
   assert.equal(f.livePools.length,2);
   assert.equal(f.poolManager.snapshot().ready,2);
   assert.equal(f.poolManager.snapshot().leases,0);
   for(const [t,pid] of [["a",a],["b",b]]){
    assert.equal(await backendExistsB2(t,pid),true);
    await use(t,async c=>{
     const row=(await c.query("SELECT state,xact_start FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];
     assert.deepEqual(row,{state:"idle",xact_start:null});
    });
   }
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});
test("DBT-03B2A idle sweep closes actual A backend while active-age B is preserved and A reconnects",async()=>{
 let now=0;
 try{
  await withB1({clock:()=>now},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1"),oldPool=f.livePools[0];
   now=600;
   assert.equal(await f.execute("2"),"committed");
   const b=lastWritePidB2(f,"2"),peerPool=f.livePools[1];
   now=999;
   f.poolManager.sweepIdle();
   assert.equal(f.poolManager.snapshot().ready,2);
   assert.equal(await backendExistsB2("a",a),true);
   now=1000;
   f.poolManager.sweepIdle();
   await untilB2(()=>f.poolManager.snapshot().pools===1,"idle pool did not close");
   assert.equal(oldPool.totalCount,0);
   await untilB2(async()=>!(await backendExistsB2("a",a)),"old A backend remained visible");
   assert.equal(await backendExistsB2("b",b),true);
   assert.equal(peerPool.totalCount,1);
   assert.equal(await f.execute("1"),"committed");
   assert.notEqual(lastWritePidB2(f,"1"),a);
   assert.notEqual(f.livePools[2],oldPool);
   assert.equal(await f.execute("2"),"committed");
   assert.equal(lastWritePidB2(f,"2"),b);
   assert.equal(f.livePools.length,3);
   assert.equal(f.poolManager.snapshot().ready,2);
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(f.poolManager.snapshot().trackedTenants,2);
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});
test("DBT-03B2A stopping manager closes both real backends and denies subsequent transaction admission",async()=>{
 try{
  await withB1({},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1");
   assert.equal(await f.execute("2"),"committed");
   const b=lastWritePidB2(f,"2");
   const count=f.events.length;
   await f.close();
   assert.equal(f.poolManager.snapshot().stopped,true);
   assert.equal(f.poolManager.snapshot().pools,0);
   assert.equal(f.poolManager.snapshot().leases,0);
   for(const p of f.livePools)assert.equal(p.totalCount,0);
   for(const [t,pid] of [["a",a],["b",b]]){
    await untilB2(async()=>!(await backendExistsB2(t,pid)),"stopped backend remained visible");
   }
   await assert.rejects(f.execute("1"),routeDenied);
   await assert.rejects(f.execute("2"),routeDenied);
   assert.equal(f.events.length,count);
   assert.equal(f.livePools.length,2);
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

async function pollB2B(predicate,message,ms=2500){
 const end=Date.now()+ms;
 while(!(await predicate())){
  assert.ok(Date.now()<end,message);
  await new Promise(setImmediate);
 }
}
function deferredB2B(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
function outcomeB2B(p){return p.then(value=>({value}),error=>({error}));}
test("DBT-03B2B active transaction survives idle sweep and capacity pressure",async()=>{
 let now=0,pid,entered=false;
 const gate=deferredB2B();
 try{
  await withB1({clock:()=>now,beforeWrite:async(org,p)=>{
   if(org==="1"){pid=p;entered=true;await gate.promise;}
  }},async f=>{
   const pending=outcomeB2B(f.execute("1"));
   try{
    await pollB2B(()=>entered,"A never entered active transaction");
    await use("a",async c=>{
     const r=(await c.query("SELECT state,xact_start IS NOT NULL AS in_tx FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];
     assert.deepEqual(r,{state:"idle in transaction",in_tx:true});
    });
    now=2000;
    f.poolManager.sweepIdle();
    if(f.poolManager.snapshot().draining!==0||f.poolManager.snapshot().ready!==1)
     assert.fail("DBT_ACTIVE_LEASE_EVICTION_VIOLATION");
    assert.equal(f.poolManager.snapshot().leases,1);
    assert.equal(await f.execute("2"),"committed");
    assert.equal(f.poolManager.snapshot().pools,2);
    await assert.rejects(f.execute("1"),routeDenied);
    assert.equal(f.poolManager.snapshot().ready,2);
    assert.equal(f.poolManager.snapshot().leases,1);
    assert.equal(await backendExistsB2("a",pid),true);
   }finally{gate.resolve();const result=await pending;assert.equal(result.value,"committed");}
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(lastWritePidB2(f,"1"),pid);
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"dbt-03b1-committed");
   now=3000;
   f.poolManager.sweepIdle();
   await pollB2B(()=>f.poolManager.snapshot().pools===0,"released idle pools did not drain");
   await pollB2B(async()=>!(await backendExistsB2("a",pid)),"evicted A backend remained visible");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});
test("DBT-03B2B real B lock timeout releases lease and destroys backend while A serves",async()=>{
 let pid;
 try{
  await withB1({waitForProbeLock:"2",beforeWrite:async(org,p)=>{if(org==="2")pid=p;}},async f=>{
   await use("b",async witness=>{
    await witness.query("SELECT pg_advisory_lock(83032)");
    const pending=outcomeB2B(f.execute("2"));
    const waiting=async()=>pid!==undefined&&(await witness.query(
     "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND state='active' AND wait_event_type='Lock' AND wait_event='advisory') AS waiting",[pid]
    )).rows[0].waiting;
    try{
     await pollB2B(waiting,"B did not enter actual advisory lock wait",1300);
     await Promise.all([1,2,3].map(()=>assert.rejects(f.execute("2"),routeDenied)));
     assert.equal(f.poolManager.snapshot().leases,1);
     assert.equal(await f.execute("1"),"committed");
     assert.equal(await waiting(),true,"B must still be waiting after A commits");
     const failed=await pending;
     assert.ok(routeDenied(failed.error));
     assert.ok(f.events.includes("probe-lock-error:55P03"),"expected actual PostgreSQL lock timeout");
     assert.equal(f.poolManager.snapshot().leases,0);
     assert.equal(await probeValue("b"),"locator-b");
     await pollB2B(async()=>!(await backendExistsB2("b",pid)),"failed backend remained visible");
    }finally{
     await witness.query("SELECT pg_advisory_unlock(83032)");
     await pending;
    }
   });
   const old=pid;
   assert.equal(await f.execute("2"),"committed");
   assert.notEqual(lastWritePidB2(f,"2"),old);
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"dbt-03b1-committed");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

test("DBT-03B2B2 explicit caller cancellation rolls back real staged write and closes backend while peer serves",{timeout:15000},async()=>{
 const controller=new AbortController(),gate=deferredB2B();
 let pid,observed,first=true;
 try{
  await withB1({afterWrite:async(org,p,signal)=>{
   if(org==="2"&&first){first=false;pid=p;observed=signal;await gate.promise;}
  }},async f=>{
   const pending=outcomeB2B(f.execute("2","admin-write-probe",controller.signal));
   try{
    await pollB2B(()=>pid!==undefined,"B staged write not reached");
    await use("b",async c=>{
     const row=(await c.query("SELECT state,xact_start IS NOT NULL AS in_tx FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];
     assert.deepEqual(row,{state:"idle in transaction",in_tx:true});
    });
    assert.equal(await probeValue("b"),"locator-b");
    controller.abort();
    assert.equal(observed.aborted,true);
    assert.equal(f.poolManager.snapshot().leases,1);
    assert.equal(await f.execute("1"),"committed");
    assert.equal(f.poolManager.snapshot().leases,1);
   }finally{gate.resolve();const result=await pending;assert.ok(routeDenied(result.error));}
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(await probeValue("b"),"locator-b");
   await pollB2B(async()=>!(await backendExistsB2("b",pid)),"cancelled backend remained visible");
   assert.equal(await f.execute("2"),"committed");
   assert.notEqual(lastWritePidB2(f,"2"),pid);
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"dbt-03b1-committed");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});
test("DBT-03B2B2 actual PostgreSQL statement timeout rolls back staged write and closes backend",{timeout:15000},async()=>{
 let pid;
 try{
  await withB1({statementWait:"2",afterWrite:async(org,p)=>{if(org==="2")pid=p;}},async f=>{
   await use("b",async witness=>{
    await witness.query("SELECT pg_advisory_lock(83033)");
    const pending=outcomeB2B(f.execute("2"));
    const waiting=async()=>pid!==undefined&&(await witness.query(
     "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND state='active' AND wait_event_type='Lock' AND wait_event='advisory') AS waiting",[pid]
    )).rows[0].waiting;
    try{
     await pollB2B(waiting,"B never reached statement lock wait",1000);
     assert.equal(await probeValue("b"),"locator-b");
     assert.equal(await f.execute("1"),"committed");
     assert.equal(await waiting(),true);
     const failed=await pending;
     assert.ok(routeDenied(failed.error));
     assert.ok(f.events.includes("probe-statement-error:57014"),"expected server statement cancellation SQLSTATE");
     assert.equal(f.poolManager.snapshot().leases,0);
     assert.equal(await probeValue("b"),"locator-b");
     await pollB2B(async()=>!(await backendExistsB2("b",pid)),"timed-out backend remained visible");
    }finally{
     await witness.query("SELECT pg_advisory_unlock(83033)");
     await pending;
    }
   });
   const previous=pid;
   assert.equal(await f.execute("2"),"committed");
   assert.notEqual(lastWritePidB2(f,"2"),previous);
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"dbt-03b1-committed");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

test("DBT-03B2B3 drain deadline cancels real staged write and retains capacity until rollback and physical closure",{timeout:15000},async()=>{
 const entered=deferredB2B(),hold=deferredB2B();let pid,signal;
 try{
  await withB1({drainMs:100,afterWrite:async(org,p,s)=>{
   if(org==="2"){pid=p;signal=s;entered.resolve();await hold.promise;}
  }},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const pending=outcomeB2B(f.execute("2"));
   try{
    await entered.promise;
    assert.equal(await probeValue("b"),"locator-b");
    f.poolManager.stop();
    await pollB2B(()=>f.poolManager.snapshot().quarantined===1,"active pool was not quarantined");
    assert.equal(signal.aborted,true);
    assert.equal(f.events.filter(e=>e==="drain-timeout").length,1);
    assert.equal(f.poolManager.snapshot().leases,1);
    assert.equal(f.poolManager.snapshot().pools,1);
    await assert.rejects(f.execute("2"),routeDenied);
    assert.equal(await backendExistsB2("b",pid),true);
    assert.equal(await probeValue("b"),"locator-b");
   }finally{hold.resolve();const result=await pending;assert.ok(routeDenied(result.error));}
   assert.equal(f.poolManager.snapshot().leases,0);
   await pollB2B(()=>f.poolManager.snapshot().pools===0,"late cleanup did not reclaim pool");
   await pollB2B(async()=>!(await backendExistsB2("b",pid)),"old backend still exists");
   assert.equal(await probeValue("b"),"locator-b");
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

test("DBT-03B2B4 logical rotation closes idle old backend and preserves peer without overlap capacity",{timeout:15000},async()=>{
 try{
  await withB1({logicalRotation:true,clock:()=>0},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1");
   assert.equal(await f.execute("2"),"committed");
   const old=lastWritePidB2(f,"2"),oldPool=f.livePools[1];
   assert.equal(await backendExistsB2("b",old),true);
   const stale=await f.prepare("2");
   f.rotate("2");
   const count=f.events.length;
   await assert.rejects(f.executePrepared("2",stale),routeDenied);
   assert.equal(f.events.length,count);
   // With no overlap slots, the first new admission drains old then denies.
   await assert.rejects(f.execute("2"),routeDenied);
   await pollB2B(()=>f.poolManager.snapshot().pools===1,"old generation pool not reclaimed");
   await pollB2B(async()=>!(await backendExistsB2("b",old)),"old generation backend still visible");
   assert.equal(oldPool.totalCount,0);
   assert.equal(await f.execute("1"),"committed");
   assert.equal(lastWritePidB2(f,"1"),a);
   assert.equal(await f.execute("2"),"committed");
   assert.notEqual(lastWritePidB2(f,"2"),old);
   assert.equal(f.livePools.length,3);
   assert.equal(f.poolManager.snapshot().ready,2);
   assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(f.poolManager.snapshot().drainTimeouts,0);
   assert.equal(await probeValue("a"),"dbt-03b1-committed");
   assert.equal(await probeValue("b"),"dbt-03b1-committed");
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

test("DBT-03B2B4 logical rotation overlaps real backends, denies stale work, rolls back old staged write and preserves peer",{timeout:15000},async()=>{
 const oldHold=deferredB2B(),newHold=deferredB2B();let oldPid,newPid,oldSignal;
 try{
  await withB1({logicalRotation:true,rotationOverlap:true,clock:()=>0,drainMs:3000,
   beforeWrite:async(org,p)=>{
    if(org==="2"&&oldPid!==undefined&&p!==oldPid){newPid=p;await newHold.promise;}
   },
   afterWrite:async(org,p,s)=>{
    if(org==="2"&&oldPid===undefined){oldPid=p;oldSignal=s;await oldHold.promise;}
   }
  },async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1"),stale=await f.prepare("2");
   const old=outcomeB2B(f.execute("2"));
   let fresh;
   try{
    await pollB2B(()=>oldPid!==undefined,"old staged write not reached");
    assert.equal(await probeValue("b"),"locator-b");
    f.rotate("2");
    const count=f.events.length;
    await assert.rejects(f.executePrepared("2",stale),routeDenied);
    assert.equal(f.events.length,count);
    fresh=outcomeB2B(f.execute("2"));
    await pollB2B(()=>newPid!==undefined,"new generation backend did not reach write boundary");
    assert.notEqual(newPid,oldPid);
    assert.equal(f.poolManager.snapshot().draining,1);
    assert.equal(f.poolManager.snapshot().ready,2);
    assert.equal(f.poolManager.snapshot().pools,3);
    assert.equal(f.poolManager.snapshot().leases,2);
    assert.equal(oldSignal.aborted,false);
    await use("b",async c=>{
     const rows=(await c.query("SELECT pid,state,xact_start IS NOT NULL AS in_tx FROM pg_stat_activity WHERE datname=current_database() AND usename=current_user AND pid=ANY($1::int[])",[[oldPid,newPid]])).rows;
     assert.equal(rows.length,2);
     for(const row of rows){assert.equal(row.state,"idle in transaction");assert.equal(row.in_tx,true);}
    });
    assert.equal(await f.execute("1"),"committed");
    assert.equal(lastWritePidB2(f,"1"),a);
    assert.equal(f.poolManager.snapshot().leases,2);
    oldHold.resolve();
    const result=await old;
    assert.ok(routeDenied(result.error),"old staged write must fail final current-registry recheck");
    assert.equal(await probeValue("b"),"locator-b");
    await pollB2B(async()=>!(await backendExistsB2("b",oldPid)),"old generation backend remained visible");
    await pollB2B(()=>f.poolManager.snapshot().pools===2,"old generation capacity not reclaimed");
    assert.equal(await backendExistsB2("b",newPid),true);
    assert.equal(f.poolManager.snapshot().leases,1);
    assert.equal(f.poolManager.snapshot().drainTimeouts,0);
    newHold.resolve();
    assert.equal((await fresh).value,"committed");
    assert.equal(lastWritePidB2(f,"2"),newPid);
    assert.equal(await f.execute("1"),"committed");
    assert.equal(lastWritePidB2(f,"1"),a);
    assert.equal(f.poolManager.snapshot().leases,0);
    assert.equal(f.poolManager.snapshot().ready,2);
    assert.equal(await probeValue("b"),"dbt-03b1-committed");
   }finally{oldHold.resolve();newHold.resolve();await old;if(fresh)await fresh;}
  });
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

test("DBT-03B2B5 disposable role quota denial preserves peer runner and recovers after slot release",{timeout:15000},async()=>{
 const opened=[];
 try{
  await withB1({observeCheckoutError:true,clock:()=>0},async f=>{
   assert.equal(await f.execute("1"),"committed");
   const a=lastWritePidB2(f,"1"),peerPool=f.livePools[0];
   try{
    // Use only the fixed, existing CI fixture quota; never change it.
    for(let i=0;i<3;i++){
     const c=new Client(config("b","b"));opened.push(c);await c.connect();
    }
    const witness=opened[0];
    const roleCount=async()=>(await witness.query(
     "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename=current_user AND datname=current_database() AND backend_type='client backend'"
    )).rows[0].n;
    assert.equal((await witness.query("SELECT rolconnlimit FROM pg_roles WHERE rolname=current_user")).rows[0].rolconnlimit,3);
    assert.equal(await roleCount(),3);
    const visibleB=()=>transaction(witness,async()=>{await scope(witness,"b");return (await read(witness)).rows[0].value;});
    assert.equal(await visibleB(),"locator-b");
    const before=f.events.length;
    await assert.rejects(f.execute("2"),routeDenied);
    assert.deepEqual(f.events.slice(before),["checkout-capacity-denied"]);
    assert.equal(f.poolManager.snapshot().leases,0);
    assert.equal(f.livePools.length,2);
    const recoveringPool=f.livePools[1];
    assert.equal(recoveringPool.totalCount,0);
    assert.equal(recoveringPool.waitingCount,0);
    assert.equal(await roleCount(),3);
    assert.equal(await visibleB(),"locator-b");
    assert.equal(await f.execute("1"),"committed");
    assert.equal(lastWritePidB2(f,"1"),a);
    assert.equal(peerPool.totalCount,1);
    assert.equal(await roleCount(),3);
    assert.equal(await probeValue("a"),"dbt-03b1-committed");
    const released=opened.at(-1);
    await released.end();opened.pop();
    await pollB2B(async()=>await roleCount()===2,"released fixture connection remained visible");
    assert.equal(await f.execute("2"),"committed");
    assert.equal(recoveringPool.totalCount,1);
    assert.equal(f.livePools.length,2);
    assert.equal(await roleCount(),3);
    assert.equal(await visibleB(),"dbt-03b1-committed");
    assert.equal(await f.execute("1"),"committed");
    assert.equal(lastWritePidB2(f,"1"),a);
    assert.equal(f.poolManager.snapshot().ready,2);
    assert.equal(f.poolManager.snapshot().leases,0);
    assert.equal(f.events.filter(e=>e==="checkout-capacity-denied").length,1);
   }finally{await Promise.all(opened.splice(0).map(c=>c.end()));}
  });
 }finally{
  await Promise.all(opened.splice(0).map(c=>c.end()));
  await Promise.all([restoreProbe("a"),restoreProbe("b")]);
 }
});

function registryConfig(kind){
 assert.ok(["reader","writer"].includes(kind));
 return {...config("a","a"),user:"fmr_dbt_registry_"+kind,password:"ci_only_registry_"+kind+"_password",database:"fmr_dbt_registry_test"};
}
async function withRegistry(kind,work){
 const c=new Client(registryConfig(kind));
 try{
  await c.connect();
  assert.deepEqual((await c.query("SELECT current_database() AS db,current_user AS role")).rows[0],
   {db:"fmr_dbt_registry_test",role:"fmr_dbt_registry_"+kind});
  return await work(c);
 }finally{await c.end();}
}
async function registryRow(c,id){
 return (await c.query("SELECT organization_id,environment,locator_id,endpoint_id,credential_generation,secret_reference,status FROM dbt_registry.tenant_registry WHERE organization_id=$1::bigint",[id])).rows[0];
}
async function advanceRegistry(c,org,locator,expected,next,endpoint,reference){
 return (await c.query("SELECT dbt_registry.advance_generation($1::bigint,$2,$3::bigint,$4::bigint,$5,$6) AS advanced",[org,locator,expected,next,endpoint,reference])).rows[0].advanced;
}
test("DBT-G2-03C registry roles are isolated and direct modification is denied",async()=>{
 await withRegistry("reader",async c=>{
  assert.equal((await registryRow(c,"1")).credential_generation,"9");
  await assert.rejects(c.query("UPDATE dbt_registry.tenant_registry SET credential_generation=10"),sqlstate("42501"));
  await assert.rejects(advanceRegistry(c,"1","locator-a","9","10","endpoint-a","fixture-a-10"),sqlstate("42501"));
 });
 await withRegistry("writer",async c=>{
  for(const sql of ["SELECT * FROM dbt_registry.tenant_registry","UPDATE dbt_registry.tenant_registry SET credential_generation=10","DELETE FROM dbt_registry.tenant_registry","TRUNCATE dbt_registry.tenant_registry","CREATE TABLE dbt_registry.bad(id int)","SET ROLE fmr_dbt_registry_owner"])
   await assert.rejects(c.query(sql),sqlstate("42501"));
 });
 for(const kind of ["reader","writer"]){
  for(const t of ["a","b"]){
   const c=new Client({...registryConfig(kind),database:"fmr_dbt_"+t+"_test"});
   try{await assert.rejects(c.connect(),sqlstate("42501"));}finally{await c.end();}
  }
 }
 for(const t of ["a","b"]){
  const c=new Client({...config(t,t),database:"fmr_dbt_registry_test"});
  try{await assert.rejects(c.connect(),sqlstate("42501"));}finally{await c.end();}
 }
});
test("DBT-G2-03C atomic successor rejects invalid transitions and conflicting binding",async()=>{
 await withRegistry("writer",async c=>{
  await c.query("BEGIN");
  try{
   const invalid=await advanceRegistry(c,"1","locator-a","9","9","endpoint-a","conflict");
   if(invalid!==false)assert.fail("DBT_REGISTRY_MONOTONIC_VIOLATION");
   for(const args of [
    ["1","locator-a","9","8","endpoint-a","fixture-a-8"],
    ["1","locator-a","9","11","endpoint-a","fixture-a-11"],
    ["1","wrong-locator","9","10","endpoint-a","fixture-a-10"],
    ["1","locator-a","8","9","endpoint-a","fixture-a-9"],
    ["1","locator-a","9","10","invalid endpoint","fixture-a-10"],
    ["1","locator-a","9","10","endpoint-a",null],
    ["3","locator-c","9223372036854775807","9223372036854775807","endpoint-c","fixture-c-max"]
   ])assert.equal(await advanceRegistry(c,...args),false);
  }finally{await c.query("ROLLBACK");}
 });
 await withRegistry("reader",async c=>assert.equal((await registryRow(c,"1")).secret_reference,"fixture-a-9"));
});
test("DBT-G2-03C serialized compare-and-set persists exactly one competing successor", {timeout:15000},async()=>{
 await withRegistry("writer",async first=>withRegistry("writer",async second=>{
  let pending;let began=false;
  try{
   await first.query("BEGIN");began=true;
   assert.equal(await advanceRegistry(first,"2","locator-b","99","100","endpoint-b","fixture-b-100"),true);
   pending=outcomeB2B(advanceRegistry(second,"2","locator-b","99","100","endpoint-b","fixture-b-conflict"));
   await pollB2B(async()=>{
    await first.query("SELECT pg_stat_clear_snapshot()");
    const r=await first.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1 AND usename=current_user",[second.processID]);
    return r.rows[0]?.wait_event_type==="Lock";
   },"expected competing registry update to wait on row lock");
   await first.query("COMMIT");began=false;
   assert.deepEqual(await pending,{value:false});
  }finally{
   if(began)await first.query("ROLLBACK");
   if(pending)await pending;
  }
 }));
 // Fresh independent connection, not an in-memory registry or cached result.
 await withRegistry("reader",async c=>{
  assert.deepEqual(await registryRow(c,"2"),{organization_id:"2",environment:"test",locator_id:"locator-b",endpoint_id:"endpoint-b",credential_generation:"100",secret_reference:"fixture-b-100",status:"ready"});
  assert.equal((await registryRow(c,"1")).credential_generation,"9");
 });
});

async function persistentReader(){
 const {createPostgresRegistryReader}=await import("../src/config/postgres-registry-reader.mts");
 return createPostgresRegistryReader("test",async(sql,args,signal)=>{
  assert.ok(!signal.aborted);
  return withRegistry("reader",async c=>{
   assert.ok(!signal.aborted);
   const result=await c.query(sql,[...args]);
   assert.ok(!signal.aborted);
   return result.rows;
  });
 },2,1500);
}
test("DBT-G2-03C2 typed reader rejects malformed bindings and bounds late transport settlement", {timeout:5000},async()=>{
 const {createPostgresRegistryReader}=await import("../src/config/postgres-registry-reader.mts");
 const valid={organizationId:"1",environment:"test",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"9007199254740993",secretReference:"fixture-a-9",status:"ready"};
 let rows=[valid],calls=0;
 const reader=createPostgresRegistryReader("test",async(sql,args)=>{
  calls++;assert.deepEqual(args,["1","test"]);assert.ok(sql.includes("$1::bigint")&&sql.includes("$2"));return rows;
 },1,1000);
 assert.deepEqual(await reader.readRegistry("1"),valid);
 assert.equal(Object.isFrozen(await reader.readRegistry("1")),true);
 for(const value of [[],[valid,valid],[{...valid,status:"suspended"}],[{...valid,organizationId:"2"}],[{...valid,environment:"production"}],[{...valid,credentialGeneration:9007199254740992}],[{...valid,credentialGeneration:"9223372036854775808"}],[{...valid,secretReference:"bad ref"}],[Object.create(valid)]]){
  rows=value;await assert.rejects(reader.readRegistry("1"),routeDenied);
 }
 const before=calls;
 await assert.rejects(reader.readRegistry("1 OR 1=1"),routeDenied);
 assert.equal(calls,before);assert.equal(reader.snapshot().pending,0);
 const gate=deferredB2B(),entered=deferredB2B();let observed;
 const slow=createPostgresRegistryReader("test",async(_sql,_args,signal)=>{observed=signal;entered.resolve();await gate.promise;return [valid];},1,50);
 const pending=outcomeB2B(slow.readRegistry("1"));
 try{
  await entered.promise;
  assert.ok(routeDenied((await pending).error));assert.equal(observed.aborted,true);
  assert.equal(slow.snapshot().pending,1);
  await assert.rejects(slow.readRegistry("1"),routeDenied);
 }finally{gate.resolve();await pending;}
 await pollB2B(()=>slow.snapshot().pending===0,"registry transport did not settle");
 const caller=new AbortController();caller.abort();
 await assert.rejects(slow.readRegistry("1",caller.signal),routeDenied);
});
test("DBT-G2-03C2 independent real runners use persistent current registry and reject stale leases",{timeout:15000},async()=>{
 const readerA=await persistentReader(),readerB=await persistentReader();
 const {resolveTenantRoute}=await import("../src/config/tenant-routing.mts");
 const authority={organizationId:"1",accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};
 const issue=reader=>resolveTenantRoute("test","synthetic-proof","1",{readAuthority:async()=>authority,readRegistry:reader.readRegistry});
 try{
  const old=await issue(readerA);
  assert.equal(old.credentialGeneration,"9");
  assert.equal((await readerA.readRegistry("3")).credentialGeneration,"9223372036854775807");
  await assert.rejects(readerA.readRegistry("999"),routeDenied);
  await assert.rejects(readerA.readRegistry("4"),routeDenied);
  await withB1({registryReader:readerA.readRegistry,rotationOverlap:true},async a=>withB1({registryReader:readerB.readRegistry},async b=>{
   assert.equal(await a.execute("1"),"committed");const oldPid=lastWritePidB2(a,"1");
   assert.equal(await a.execute("2"),"committed");const peerPid=lastWritePidB2(a,"2");
   const grant=await a.prepare("1");
   await withRegistry("writer",async c=>assert.equal(await advanceRegistry(c,"1","locator-a","9","10","endpoint-a","fixture-a-10"),true));
   for(const f of [a,b]){
    const count=f.livePools.length;
    await assert.rejects(f.poolManager.withPool(old,async()=>assert.fail("stale lease ran")),routeDenied);
    assert.equal(f.livePools.length,count);
   }
   await assert.rejects(a.executePrepared("1",grant),routeDenied);
   assert.equal((await issue(readerB)).credentialGeneration,"10");
   assert.equal(await a.execute("1"),"committed");assert.notEqual(lastWritePidB2(a,"1"),oldPid);
   await untilB2(async()=>!(await backendExistsB2("a",oldPid)),"old backend not closed");
   assert.equal(await b.execute("1"),"committed");
   assert.notEqual(lastWritePidB2(a,"1"),lastWritePidB2(b,"1"));
   assert.equal(await a.execute("2"),"committed");assert.equal(lastWritePidB2(a,"2"),peerPid);
   for(const f of [a,b]){assert.equal(f.poolManager.snapshot().leases,0);assert.equal(f.poolManager.snapshot().pendingRegistryReads,0);}
  }));
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
 assert.equal(readerA.snapshot().pending,0);assert.equal(readerB.snapshot().pending,0);
});
test("DBT-G2-03C2 real registry connection exhaustion denies cached and cold admission then recovers",{timeout:15000},async()=>{
 const reader=await persistentReader(),opened=[];
 try{
  await withB1({registryReader:reader.readRegistry},async warm=>withB1({registryReader:reader.readRegistry},async cold=>{
   assert.equal(await warm.execute("1"),"committed");const pid=lastWritePidB2(warm,"1");
   try{
    for(let i=0;i<3;i++){const c=new Client(registryConfig("reader"));opened.push(c);await c.connect();}
    const events=warm.events.length;
    await assert.rejects(warm.execute("1"),routeDenied);
    await assert.rejects(cold.execute("2"),routeDenied);
    assert.equal(warm.events.length,events);assert.equal(cold.livePools.length,0);
    assert.equal(reader.snapshot().pending,0);
    await opened.pop().end();
    await pollB2B(async()=>{try{await reader.readRegistry("1");return true;}catch(e){if(!routeDenied(e))throw e;return false;}},"registry capacity did not recover");
    assert.equal(await warm.execute("1"),"committed");assert.equal(lastWritePidB2(warm,"1"),pid);
    assert.equal(await cold.execute("2"),"committed");
    assert.equal(reader.snapshot().pending,0);
   }finally{await Promise.all(opened.splice(0).map(c=>c.end()));}
  }));
 }finally{await Promise.all(opened.splice(0).map(c=>c.end()));await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
});

function witnessConfig(kind){
 const base=registryConfig(kind),port=Number(process.env.FMR_DBT_WITNESS_PORT);
 assert.ok(Number.isInteger(port)&&port>1024&&port<=65535);
 assert.notEqual(port,base.port);assert.notEqual(port,Number(process.env.db_port||5432));
 return {...base,port,password:"ci_only_witness_"+kind+"_password",database:"fmr_dbt_witness_test"};
}
async function withWitness(kind,work){
 const c=new Client(witnessConfig(kind));
 try{
  await c.connect();
  assert.deepEqual((await c.query("SELECT current_database() AS db,current_user AS role")).rows[0],
   {db:"fmr_dbt_witness_test",role:"fmr_dbt_registry_"+kind});
  return await work(c);
 }finally{await c.end();}
}
async function recoveryReader(){
 const {createRecoveryRegistryReader}=await import("../src/config/recovery-registry-reader.mts");
 const transport=useStore=>async(sql,args,signal)=>{
  assert.ok(!signal.aborted);
  return useStore("reader",async c=>{
   assert.ok(!signal.aborted);
   const result=await c.query(sql,[...args]);
   assert.ok(!signal.aborted);return result.rows;
  });
 };
 return createRecoveryRegistryReader("test",transport(withRegistry),transport(withWitness),2,1000);
}
test("DBT-G2-03D1 separate persistent witness denies interrupted updates and permits exact recovery",{timeout:15000},async()=>{
 const reader=await recoveryReader(),fresh=await recoveryReader();
 // Earlier ordered integration tests advanced registry A to 10 and B to 100;
 // the independent witness service still has its original generation rows.
 await assert.rejects(reader.readRegistry("1"),routeDenied);
 await assert.rejects(reader.readRegistry("2"),routeDenied);
 await withWitness("writer",async c=>{
  assert.equal(await advanceRegistry(c,"1","locator-a","9","10","endpoint-a","fixture-a-10"),true);
  assert.equal(await advanceRegistry(c,"2","locator-b","99","100","endpoint-b","fixture-b-100"),true);
 });
 assert.equal((await reader.readRegistry("1")).credentialGeneration,"10");
 assert.equal((await reader.readRegistry("2")).credentialGeneration,"100");
 try{
  await withB1({registryReader:reader.readRegistry,rotationOverlap:true},async warm=>withB1({registryReader:fresh.readRegistry},async cold=>{
   assert.equal(await warm.execute("1"),"committed");
   const oldPid=lastWritePidB2(warm,"1");
   assert.equal(await warm.execute("2"),"committed");const peerPid=lastWritePidB2(warm,"2");
   const grant=await warm.prepare("1");
   // Witness-first publication leaves a deliberate fail-closed gap until
   // the registry commits the exact retained successor.
   await withWitness("writer",async c=>{
    assert.equal(await advanceRegistry(c,"1","locator-a","10","11","endpoint-a","fixture-a-11"),true);
    assert.equal(await advanceRegistry(c,"1","locator-a","11","10","endpoint-a","fixture-a-10"),false);
   });
   const count=warm.events.length;
   await assert.rejects(warm.executePrepared("1",grant),routeDenied);
   await assert.rejects(warm.execute("1"),routeDenied);
   await assert.rejects(cold.execute("1"),routeDenied);
   assert.equal(warm.events.length,count);assert.equal(cold.livePools.length,0);
   assert.equal(await warm.execute("2"),"committed");assert.equal(lastWritePidB2(warm,"2"),peerPid);
   await withRegistry("writer",async c=>assert.equal(await advanceRegistry(c,"1","locator-a","10","11","endpoint-a","fixture-a-11"),true));
   assert.equal((await fresh.readRegistry("1")).credentialGeneration,"11");
   assert.equal(await warm.execute("1"),"committed");assert.notEqual(lastWritePidB2(warm,"1"),oldPid);
   await untilB2(async()=>!(await backendExistsB2("a",oldPid)),"old A backend did not close");
   assert.equal(await cold.execute("1"),"committed");
   assert.equal(await warm.execute("2"),"committed");assert.equal(lastWritePidB2(warm,"2"),peerPid);
   for(const f of [warm,cold])assert.equal(f.poolManager.snapshot().leases,0);
  }));
 }finally{await Promise.all([restoreProbe("a"),restoreProbe("b")]);}
 assert.deepEqual(reader.snapshot(),{registryPending:0,witnessPending:0});
 assert.deepEqual(fresh.snapshot(),{registryPending:0,witnessPending:0});
});

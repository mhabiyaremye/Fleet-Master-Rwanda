"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {Client}=require("pg");
const {tenantConfig,generation,probe}=require("./dbt-g2-03d2-support.cjs");
const deny=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const old={environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",database:"fmr_dbt_a_test",credentialGeneration:"12",secretReference:"fixture-a-12",login:"fmr_dbt_a"};
const next={...old,credentialGeneration:"13",secretReference:"fixture-a-13",login:"fmr_dbt_a_replacement"};
const replacement=()=>({...tenantConfig("a","a"),user:next.login,password:"ci_only_dbt_a_replacement_password"});
async function use(cfg,work){
 const c=new Client(cfg);
 try{await c.connect();return await work(c);}finally{await c.end();}
}
async function manifest(c){
 const row=(await c.query(`SELECT
  NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit) AND rolcanlogin AS restricted,
  NOT EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND (pg_has_role(current_user,p.oid,'MEMBER') OR pg_has_role(current_user,p.oid,'USAGE') OR pg_has_role(current_user,p.oid,'SET'))) AS no_parent
  FROM pg_roles WHERE rolname=current_user`)).rows[0];
 const databases=(await c.query(`SELECT datname,has_database_privilege(current_user,oid,'CONNECT') AS connect,has_database_privilege(current_user,oid,'TEMP') AS temp,has_database_privilege(current_user,oid,'CREATE') AS create_priv FROM pg_database ORDER BY datname`)).rows;
 const schemas=(await c.query(`SELECT nspname,has_schema_privilege(current_user,oid,'USAGE') AS usage,has_schema_privilege(current_user,oid,'CREATE') AS create_priv FROM pg_namespace WHERE nspname IN ('dbt_fixture','public') ORDER BY nspname`)).rows;
 const tables=(await c.query(`SELECT relname,has_table_privilege(current_user,c.oid,'SELECT') AS sel,has_table_privilege(current_user,c.oid,'INSERT') AS ins,has_table_privilege(current_user,c.oid,'UPDATE') AS upd,has_table_privilege(current_user,c.oid,'DELETE') AS del,has_table_privilege(current_user,c.oid,'TRUNCATE') AS trunc,has_table_privilege(current_user,c.oid,'REFERENCES') AS refs,has_table_privilege(current_user,c.oid,'TRIGGER') AS trig,pg_get_userbyid(relowner)=current_user AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='dbt_fixture' AND relkind='r' ORDER BY relname`)).rows;
 const authority=(await c.query(`SELECT NOT has_any_column_privilege(current_user,'dbt_fixture.memberships','UPDATE') AND NOT has_any_column_privilege(current_user,'dbt_fixture.identity_marker','UPDATE') AS immutable,
 has_function_privilege(current_user,'dbt_fixture.lock_membership(bigint)','EXECUTE') AS lock_exec,
 relrowsecurity AND relforcerowsecurity AS rls FROM pg_class WHERE oid='dbt_fixture.probes'::regclass`)).rows[0];
 return {row,databases,schemas,tables,authority};
}
function checkManifest(m){
 assert.deepEqual(m.row,{restricted:true,no_parent:true});
 assert.deepEqual(m.databases.map(x=>x.datname),["fmr_dbt_a_test","fmr_dbt_b_test","fmr_dbt_registry_test","fmr_dbt_restore_test","postgres","template0","template1"]);
 // template0's CONNECT ACL is inherited but datallowconn=false. Explicitly
 // check every connectable fixture database; do not imply template0 access.
 for(const x of m.databases.filter(x=>x.datname!=="template0"))assert.deepEqual(x,{datname:x.datname,connect:x.datname===old.database,temp:false,create_priv:false});
 assert.deepEqual(m.schemas,[{nspname:"dbt_fixture",usage:true,create_priv:false},{nspname:"public",usage:false,create_priv:false}]);
 for(const name of ["identity_marker","memberships","probes"]){
  const write=name==="probes";
  assert.deepEqual(m.tables.find(x=>x.relname===name),{relname:name,sel:true,ins:write,upd:write,del:write,trunc:false,refs:false,trig:false,owner:false});
 }
 assert.equal(m.tables.length,3);
 assert.deepEqual(m.authority,{immutable:true,lock_exec:true,rls:true});
}
async function observation(c,reference){
 const m=await manifest(c);checkManifest(m);
 const actual=(await c.query(`SELECT current_database() AS database,current_user AS login,session_user AS "sessionLogin",
 environment,organization_id::text AS "organizationId",locator_id AS "locatorId",endpoint_id AS "endpointId",
 schema_version=1 AS "schemaCompatible",organization_status FROM dbt_fixture.identity_marker`)).rows[0];
 assert.equal(actual.organization_status,"active");
 assert.equal((await c.query("SELECT * FROM dbt_fixture.probes")).rowCount,0);
 await c.query("BEGIN");
 try{
  const member=(await c.query("SELECT * FROM dbt_fixture.lock_membership(7)")).rows[0];
  assert.deepEqual(member,{membership_id:"7",organization_id:"1",user_id:3,role:"admin",status:"approved",version:"1"});
  await c.query("SELECT set_config('fmr.organization_id','2',true)");
  assert.equal((await c.query("SELECT * FROM dbt_fixture.probes")).rowCount,0);
  assert.equal((await c.query("UPDATE dbt_fixture.probes SET value='foreign'")).rowCount,0);
  await c.query("SELECT set_config('fmr.organization_id','1',true),set_config('fmr.membership_id','7',true)");
  assert.equal((await c.query("UPDATE dbt_fixture.probes SET value='replacement-validation' WHERE record_id=1")).rowCount,1);
 }finally{await c.query("ROLLBACK");}
 assert.equal((await c.query("SELECT * FROM dbt_fixture.probes")).rowCount,0);
 return {...actual,runtimeRestricted:m.row.restricted&&m.row.no_parent,authorityImmutable:m.authority.immutable,privilegesEquivalent:JSON.stringify(m)===JSON.stringify(reference),probePassed:true};
}
async function unchanged(){
 for(const store of ["current","witness"])assert.deepEqual(await generation(store,"1"),{generation:"12",secret_reference:"fixture-a-12"});
 assert.equal(await probe("a"),"locator-a");assert.equal(await probe("b"),"locator-b");
}
test("DBT-G3-01A actual replacement identity authenticates with exact restricted permissions before publication",{timeout:15000},async()=>{
 const {assertReplacementObservation}=await import("../src/config/replacement-credential-validation.mts");
 await unchanged();
 let replacementBackend;
 await use(tenantConfig("a","a"),async prior=>{
  const reference=await manifest(prior);checkManifest(reference);
  const pid=(await prior.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  await use(replacement(),async c=>{
   replacementBackend=(await c.query("SELECT pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()")).rows[0];
   assert.notEqual(replacementBackend.pid,pid);
   const actual=await observation(c,reference);
   assertReplacementObservation(old,next,next,actual);
   for(const sql of ["UPDATE dbt_fixture.identity_marker SET locator_id='forged'","UPDATE dbt_fixture.memberships SET role='Driver'","CREATE TEMP TABLE dbt_bad(id int)","CREATE TABLE dbt_fixture.bad(id int)","SELECT * FROM public.dbt_public_sentinel","TRUNCATE dbt_fixture.probes","SET ROLE postgres","SET ROLE fmr_dbt_a","SET ROLE fmr_dbt_b"])
    await assert.rejects(c.query(sql),e=>e.code==="42501");
   assert.equal((await prior.query("SELECT 1 AS ok")).rows[0].ok,1);
   assert.equal(await probe("b"),"locator-b");
  });
 });
 assert.ok(replacementBackend);
 await use(replacement(),async observer=>{
  const deadline=Date.now()+1500;
  for(;;){
   const r=await observer.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND backend_start=$2::timestamptz) AS present",[replacementBackend.pid,replacementBackend.started]);
   if(!r.rows[0].present)break;
   assert.ok(Date.now()<deadline,"replacement validation backend did not close");
   await require("node:timers/promises").setTimeout(15);
  }
 });
 await unchanged();
});
test("DBT-G3-01A wrong actual login cannot validate replacement and foreign authentication is denied",{timeout:15000},async()=>{
 const {assertReplacementObservation}=await import("../src/config/replacement-credential-validation.mts");
 await use(tenantConfig("a","a"),async c=>{
  const reference=await manifest(c),actual=await observation(c,reference);
  let rejected=false;
  try{assertReplacementObservation(old,next,next,actual);}catch(e){assert.ok(deny(e));rejected=true;}
  if(!rejected)assert.fail("DBT_REPLACEMENT_LOGIN_BINDING_VIOLATION");
 });
 await assert.rejects(use({...replacement(),password:"ci_only_dbt_a_password"},async()=>{}),e=>e.code==="28P01");
 for(const database of ["fmr_dbt_b_test","fmr_dbt_registry_test","fmr_dbt_restore_test","postgres"])
  await assert.rejects(use({...replacement(),database},async()=>{}),e=>e.code==="42501");
 await assert.rejects(use(tenantConfig("b","a"),async()=>{}),e=>e.code==="42501");
 await unchanged();
});

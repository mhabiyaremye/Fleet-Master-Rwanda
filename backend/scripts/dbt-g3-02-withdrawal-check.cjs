"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {Client}=require("pg");
const {tenantConfig,reader,generation,probe}=require("./dbt-g2-03d2-support.cjs");
const {replacement,use}=require("./dbt-g3-01a-replacement-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
async function oldAdmission(){
 const c=new Client(tenantConfig("a","a"));
 let error;
 try{await c.connect();}catch(e){error=e;}finally{await c.end();}
 if(!error)assert.fail("DBT_OLD_LOGIN_ADMISSION_VIOLATION");
 // A connection timeout, wrong password or missing database is not evidence.
 assert.equal(error.code,"28000");
 assert.equal(error.message,'role "fmr_dbt_a" is not permitted to log in');
}
async function bindings(){
 for(const store of ["current","witness"]){
  assert.deepEqual(await generation(store,"1"),{generation:"13",secret_reference:"fixture-a-13"});
  assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
 }
}
async function replacementProbe(restore=false){
 return use(replacement(),async c=>{
  const r=await c.query("SELECT current_database() AS db,current_user AS login,session_user AS session_login");
  assert.deepEqual(r.rows,[{db:"fmr_dbt_a_test",login:"fmr_dbt_a_replacement",session_login:"fmr_dbt_a_replacement"}]);
  await c.query("BEGIN");
  try{
   await c.query("SELECT set_config('fmr.organization_id','1',true),set_config('fmr.membership_id','7',true)");
   if(restore)await c.query("UPDATE dbt_fixture.probes SET value='locator-a' WHERE record_id=1");
   const row=await c.query("SELECT value FROM dbt_fixture.probes WHERE record_id=1");
   assert.equal(row.rowCount,1);await c.query("COMMIT");return row.rows[0].value;
  }catch(e){await c.query("ROLLBACK");throw e;}
 });
}
test("DBT-G3-02 fresh old login denied for exact authentication reason",{timeout:15000},async()=>{
 await bindings();await oldAdmission();await oldAdmission();
 await use(replacement(),async c=>{
  const r=await c.query("SELECT rolname,rolcanlogin,rolcreaterole,rolsuper FROM pg_roles WHERE rolname IN ('fmr_dbt_a','fmr_dbt_a_replacement','fmr_dbt_b') ORDER BY rolname");
  assert.deepEqual(r.rows,[{rolname:"fmr_dbt_a",rolcanlogin:false,rolcreaterole:false,rolsuper:false},{rolname:"fmr_dbt_a_replacement",rolcanlogin:true,rolcreaterole:false,rolsuper:false},{rolname:"fmr_dbt_b",rolcanlogin:true,rolcreaterole:false,rolsuper:false}]);
  // Transaction rolls back even if a future privilege regression permits it.
  await c.query("BEGIN");
  try{await assert.rejects(c.query("ALTER ROLE fmr_dbt_a NOLOGIN"),e=>e.code==="42501");}
  finally{await c.query("ROLLBACK");}
 });
 assert.equal(await replacementProbe(),"locator-a");
 assert.equal(await probe("b"),"locator-b");
});
test("DBT-G3-02 cold runner admits replacement and peer while obsolete route and login remain denied",{timeout:25000},async()=>{
 const {resolveTenantRoute}=await import("../src/config/tenant-routing.mts");
 const authority={organizationId:"1",accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};
 const stale=await resolveTenantRoute("test","synthetic","1",{readAuthority:async()=>authority,readRegistry:async()=>({organizationId:"1",environment:"test",status:"ready",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"12",secretReference:"fixture-a-12"})});
 const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement});
 try{
  await assert.rejects(f.poolManager.withPool(stale,async()=>assert.fail("obsolete descriptor admitted")),denied);
  assert.equal(f.livePools.length,0);
  assert.equal(await f.execute("1"),"committed");
  assert.equal(await f.execute("2"),"committed");
  const event=f.events.filter(e=>e.startsWith("write:1:")).at(-1);assert.ok(event);
  await use(tenantConfig("b","b"),async c=>{
   const r=await c.query("SELECT usename,datname FROM pg_stat_activity WHERE pid=$1",[Number(event.split(":")[2])]);
   assert.deepEqual(r.rows,[{usename:"fmr_dbt_a_replacement",datname:"fmr_dbt_a_test"}]);
  });
  assert.equal(await probe("b"),"dbt-03b1-committed");
  assert.equal(f.poolManager.snapshot().leases,0);
 }finally{await f.close();}
 try{assert.equal(await replacementProbe(),"dbt-03b1-committed");await oldAdmission();await bindings();}
 finally{await Promise.all([replacementProbe(true),probe("b",true)]);}
 assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
});

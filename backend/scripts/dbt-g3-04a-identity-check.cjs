"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {Pool}=require("pg");
const {guard,reader,tenantConfig}=require("./dbt-g2-03d2-support.cjs");
const {replacement,use}=require("./dbt-g3-01a-replacement-support.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
guard();
async function route(org,registry){
 const {resolveTenantRoute}=await import("../src/config/tenant-routing.mts");
 return resolveTenantRoute("test","fixture-proof",org,{
  async readAuthority(){return {organizationId:org,accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};},
  async readRegistry(){return registry;}
 });
}
async function tracker(limit=4){
 const {DisposableSessionIdentity}=await import("../src/config/disposable-session-identity.mts");
 return new DisposableSessionIdentity("test",limit);
}
function marker(r){return {environment:"test",organizationId:r.organizationId,locatorId:r.locatorId,endpointId:r.endpointId,organizationStatus:"active",schemaVersion:1};}
const row=(b,pid=1234)=>({pid,backendStart:"1760000000000002",database:b.database,login:b.login,epoch:b.epoch,applicationName:b.applicationName,backendType:"client backend"});
async function inert(){
 const r=await route("1",{...marker({organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a"}),status:"ready",credentialGeneration:"13",secretReference:"fixture-a-13"});
 const t=await tracker(2),b=t.plan(r,{database:"fixture_a",login:"runtime_a",epoch:"1760000000000000"});
 const pool={},client={};t.attach(b,pool);const actual=row(b),handle=t.register(pool,client,r,actual,marker(r));
 return {r,t,b,pool,client,actual,handle};
}
function expectSpecificDenial(fn,message){
 let error;
 try{fn();}catch(e){error=e;}
 if(!error)assert.fail(message);
 assert.ok(denied(error));
}
test("G3-04A inert database identity mismatch is denied",{timeout:5000},async()=>{
 const {t,pool,client,actual,handle}=await inert();
 t.validate(handle,pool,client,actual);
 expectSpecificDenial(()=>t.validate(handle,pool,client,{...actual,database:"fixture_b"}),"DBT_G3_04_DATABASE_TARGET_VIOLATION");
});
test("G3-04A inert backend start mismatch is denied",{timeout:5000},async()=>{
 const {t,pool,client,actual,handle}=await inert();
 t.validate(handle,pool,client,actual);
 // One microsecond difference: no JS Date rounding.
 expectSpecificDenial(()=>t.validate(handle,pool,client,{...actual,backendStart:"1760000000000003"}),"DBT_G3_04_BACKEND_START_VIOLATION");
});
test("G3-04A inert tracking provenance bounds and exact scope",{timeout:5000},async()=>{
 const {r,t,b,pool,client,actual,handle}=await inert();
 const {DisposableSessionIdentity}=await import("../src/config/disposable-session-identity.mts");
 assert.throws(()=>new DisposableSessionIdentity("production",2),denied);
 assert.throws(()=>new DisposableSessionIdentity("staging",2),denied);
 assert.ok(Object.isFrozen(b));assert.ok(Object.isFrozen(handle));
 assert.ok(!JSON.stringify(b).includes("fixture-a-13"));
 assert.ok(Buffer.byteLength(b.applicationName)<=63);
 assert.throws(()=>t.validate({},pool,client,actual),denied);
 assert.throws(()=>t.validate(handle,{},client,actual),denied);
 assert.throws(()=>t.validate(handle,pool,{},actual),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,pid:1235}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,epoch:"1760000000000001"}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,login:"runtime_b"}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,applicationName:"fmr:"+"0".repeat(32)+":g13"}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,backendType:"autovacuum worker"}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,backendStart:1760000000000002}),denied);
 assert.throws(()=>t.validate(handle,pool,client,{...actual,secret:"not-accepted"}),denied);
 let getterCalls=0;
 const accessor={...actual};Object.defineProperty(accessor,"pid",{get(){getterCalls++;return actual.pid;}});
 assert.throws(()=>t.validate(handle,pool,client,accessor),denied);assert.equal(getterCalls,0);
 assert.throws(()=>t.register(pool,{},r,{...actual,pid:1235},{...marker(r),organizationId:"2"}),denied);
 assert.throws(()=>t.register(pool,{},r,{...actual,pid:1235,database:"fixture_b"},marker(r)),denied);
 assert.throws(()=>t.register(pool,client,r,actual,marker(r)),denied);
 assert.throws(()=>t.register(pool,{},r,actual,marker(r)),denied);
 assert.throws(()=>t.plan({...r},{database:b.database,login:b.login,epoch:b.epoch}),denied);
 const altered=await route("1",{...marker(r),status:"ready",credentialGeneration:"13",secretReference:"other-reference"});
 assert.throws(()=>t.register(pool,{},altered,{...actual,pid:1235},marker(r)),denied);
 const later=await route("1",{...marker(r),status:"ready",credentialGeneration:"14",secretReference:"fixture-a-14"});
 assert.throws(()=>t.register(pool,{},later,{...actual,pid:1235},marker(r)),denied);
 const p2=t.plan(r,{database:b.database,login:b.login,epoch:b.epoch});
 assert.notEqual(p2.poolId,b.poolId);
 assert.throws(()=>t.plan(r,{database:b.database,login:b.login,epoch:b.epoch}),denied);
 assert.throws(()=>t.attach(p2,pool),denied);
 t.discard(p2);
 assert.throws(()=>t.detach(pool),denied);
 t.release(handle,pool,client);
 assert.throws(()=>t.validate(handle,pool,client,actual),denied);
 const newHandle=t.register(pool,client,r,actual,marker(r));
 assert.notEqual(newHandle,handle);t.validate(newHandle,pool,client,actual);
 t.release(newHandle,pool,client);t.detach(pool);
 const p3=t.plan(r,{database:b.database,login:b.login,epoch:b.epoch});
 assert.throws(()=>t.attach(p3,pool),denied);t.discard(p3);
 assert.deepEqual(t.snapshot(),{plans:0,pools:0,activeLeases:0});
});
const epochSql="SELECT (extract(epoch FROM pg_postmaster_start_time())*1000000)::bigint::text AS epoch";
const physicalSql=`SELECT pid,(extract(epoch FROM backend_start)*1000000)::bigint::text AS "backendStart",
 datname AS database,usename AS login,(extract(epoch FROM pg_postmaster_start_time())*1000000)::bigint::text AS epoch,
 application_name AS "applicationName",backend_type AS "backendType"
 FROM pg_stat_activity WHERE pid=$1::integer`;
async function observed(c,pid=c.processID){const r=await c.query(physicalSql,[pid]);assert.equal(r.rowCount,1);return r.rows[0];}
async function actualMarker(c){
 const r=await c.query(`SELECT environment,organization_id::text AS "organizationId",locator_id AS "locatorId",
 endpoint_id AS "endpointId",organization_status AS "organizationStatus",schema_version AS "schemaVersion"
 FROM dbt_fixture.identity_marker WHERE current_user=session_user`);
 assert.equal(r.rowCount,1);return r.rows[0];
}
test("G3-04A real restricted pools record exact tagged identities and natural lease reuse",{timeout:20000},async()=>{
 const dual=await reader("current"),t=await tracker();
 const entries=[];
 try{
  for(const org of ["1","2"]){
   const cfg=org==="1"?replacement():tenantConfig("b","b");
   const reg=await dual.readRegistry(org,new AbortController().signal);
   const r=await route(org,reg);
   const epoch=await use(cfg,async c=>(await c.query(epochSql)).rows[0].epoch);
   const b=t.plan(r,{database:cfg.database,login:cfg.user,epoch});
   const pool=new Pool({...cfg,application_name:b.applicationName,max:1});
   const entry={pool,r,b};entries.push(entry);
   t.attach(b,pool);
   const c=await pool.connect();entry.c=c;
   const actual=await observed(c);entry.actual=actual;
   assert.equal(actual.pid,c.processID);
   assert.equal(actual.database,cfg.database);assert.equal(actual.login,cfg.user);
   assert.equal(actual.applicationName,b.applicationName);
   const m=await actualMarker(c);entry.marker=m;
   const handle=t.register(pool,c,r,actual,m);entry.handle=handle;
   t.validate(handle,pool,c,await observed(c));
  }
  const [a,b]=entries;
  assert.notEqual(a.actual.pid,b.actual.pid);assert.notEqual(a.b.poolId,b.b.poolId);
  assert.equal(a.actual.epoch,b.actual.epoch);
  assert.throws(()=>t.validate(a.handle,a.pool,a.c,b.actual),denied);
  await use(tenantConfig("b","b"),async observer=>{
   const fresh=await observed(observer,b.actual.pid);t.validate(b.handle,b.pool,b.c,fresh);
   assert.deepEqual(fresh,b.actual);
  });
  const old=b.handle;t.release(old,b.pool,b.c);b.handle=undefined;
  b.c.release();b.c=undefined;
  const reused=await b.pool.connect();b.c=reused;
  const fresh=await observed(reused);
  assert.deepEqual(fresh,b.actual);
  const newHandle=t.register(b.pool,reused,b.r,fresh,await actualMarker(reused));b.handle=newHandle;
  assert.throws(()=>t.validate(old,b.pool,reused,fresh),denied);
  t.validate(newHandle,b.pool,reused,fresh);
  // Both peers remain connected, read-only business-neutral queries.
  assert.equal((await a.c.query("SELECT 1 AS ok")).rows[0].ok,1);
  assert.equal((await b.c.query("SELECT 1 AS ok")).rows[0].ok,1);
 }finally{
  for(const e of entries){
   try{if(e.handle)t.release(e.handle,e.pool,e.c);}
   finally{try{if(e.c)e.c.release();await e.pool.end();}finally{t.detach(e.pool);}}
  }
 }
 assert.deepEqual(t.snapshot(),{plans:0,pools:0,activeLeases:0});
 assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
});

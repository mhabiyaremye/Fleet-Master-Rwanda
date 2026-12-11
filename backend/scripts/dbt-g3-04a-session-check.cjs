"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {Pool,Client}=require("pg");
const {createTracker,tagFor}=require("../tests/support/dbt-g3-04a-session-tracker.cjs");
const {guard,tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
const denied=e=>e instanceof Error&&e.message==="DBT session identity denied"&&e.cause===undefined;
function binding(overrides={}){
 return {environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",
 generation:"13",poolId:randomUUID(),operation:"no-business-operation",database:"fmr_dbt_a_test",
 login:"fmr_dbt_a_replacement",...overrides};
}
function observed(s,overrides={}){
 return {environment:s.environment,organizationId:s.organizationId,locatorId:s.locatorId,endpointId:s.endpointId,
 database:s.database,databaseOid:"12345",login:s.login,pid:123,backendStart:"1796960400.123456",backendType:"client backend",
 tag:tagFor(s),serverAddress:"172.17.0.2",serverPort:5432,epoch:"1796960000.123456",...overrides};
}
async function rejects(tracker,handle,s,o,message){
 await assert.rejects(tracker.validate(handle,s,async()=>o),denied,message);
}
test("G3-04A database mismatch rejects an otherwise exact observation",async()=>{
 const t=createTracker(),s=binding(),o=observed(s),h=t.register(s,o);
 await rejects(t,h,s,{...o,database:"fmr_dbt_b_test"},"DBT_G3_04_DATABASE_TARGET_VIOLATION");
 await rejects(t,h,s,{...o,databaseOid:"12346"},"DBT_G3_04_DATABASE_TARGET_VIOLATION");
 assert.equal((await t.validate(h,s,async()=>o)).status,"identity-matched");
});
test("G3-04A backend start mismatch rejects reused PID at microsecond precision",async()=>{
 const t=createTracker(),s=binding(),o=observed(s),h=t.register(s,o);
 await rejects(t,h,s,{...o,backendStart:"1796960400.123457"},"DBT_G3_04_BACKEND_START_VIOLATION");
 assert.equal((await t.validate(h,s,async()=>o)).status,"identity-matched");
});
test("G3-04A denies wrong tenant, endpoint, epoch, generation, login, pool, operation and tag",async()=>{
 const t=createTracker(),s=binding(),o=observed(s),h=t.register(s,o);
 for(const change of [{organizationId:"2"},{locatorId:"locator-b"},{endpointId:"endpoint-b"},{epoch:"1796960000.123457"},
 {login:"fmr_dbt_b"},{tag:"copied-or-changed"},{pid:124},{backendType:"autovacuum worker"},{serverAddress:"172.17.0.3"},{serverPort:5433},
 {environment:"production"},{backendStart:null}]){
  await rejects(t,h,s,{...o,...change});
 }
 for(const change of [{generation:"12"},{poolId:randomUUID()},{operation:randomUUID()},{organizationId:"2"},{login:"fmr_dbt_b"}]){
  await rejects(t,h,{...s,...change},o);
 }
 assert.throws(()=>t.register(s,{...o,login:"fmr_dbt_b"}),denied);
 assert.throws(()=>t.register(s,{...o,database:"fmr_dbt_b_test"}),denied);
});
test("G3-04A handles are opaque, bounded, immutable snapshots and fail closed on missing observation",async()=>{
 const t=createTracker(1),other=createTracker(),s=binding(),o=observed(s),h=t.register(s,o);
 assert.deepEqual(h,{});assert.ok(Object.isFrozen(h));
 assert.throws(()=>t.register(s,{...o,pid:124}),denied);
 await rejects(other,h,s,o);await rejects(t,{},s,o);await rejects(t,h,s,null);
 await assert.rejects(t.validate(h,s,async()=>{throw Error("private fixture detail");}),denied);
 const valid=await t.validate(h,s,async()=>o);
 o.backendStart="1796960400.123457";await rejects(t,h,s,o);
 o.backendStart="1796960400.123456";
 assert.deepEqual(await t.validate(h,s,async()=>o),valid);
 t.forget(h);await rejects(t,h,s,o);assert.equal(t.size(),0);
 const h2=t.register(s,o);assert.notEqual((await t.validate(h2,s,async()=>o)).leaseId,valid.leaseId);
});
test("G3-04A rejects concurrent duplicate physical ownership and observation after lease release",async()=>{
 const t=createTracker(),s=binding(),o=observed(s),h=t.register(s,o);
 assert.throws(()=>t.register(s,{...o,backendStart:"1796960400.123457"}),denied);
 let finish;const pending=t.validate(h,s,()=>new Promise(resolve=>{finish=resolve;}));
 t.forget(h);finish(o);await assert.rejects(pending,denied);
});
test("G3-04A exact generation strings beyond Number precision and explicit synthetic operation binding",async()=>{
 const t=createTracker(),s=binding({generation:"9007199254740993",operation:randomUUID()}),o=observed(s),h=t.register(s,o);
 assert.ok(tagFor(s).length<=63);
 await rejects(t,h,{...s,generation:"9007199254740992"},o);
 await rejects(t,h,{...s,operation:"no-business-operation"},o);
 assert.equal((await t.validate(h,s,async()=>o)).status,"identity-matched");
});
// Fixed read-only observation. No elevated monitoring role; a separate connection
// with the same restricted login observes its own role's backend only.
async function inspect(c,pid){
 const q=await c.query(`SELECT m.environment,m.organization_id::text AS "organizationId",m.locator_id AS "locatorId",
 m.endpoint_id AS "endpointId",a.datname::text AS database,a.datid::text AS "databaseOid",a.usename::text AS login,
 a.pid,extract(epoch FROM a.backend_start)::text AS "backendStart",a.backend_type AS "backendType",
 a.application_name AS tag,inet_server_addr()::text AS "serverAddress",inet_server_port() AS "serverPort",
 extract(epoch FROM pg_postmaster_start_time())::text AS epoch
 FROM pg_catalog.pg_stat_activity a CROSS JOIN dbt_fixture.identity_marker m
 WHERE a.pid=$1::integer AND current_user=session_user AND a.usename=current_user AND m.organization_status='active'`,[pid]);
 assert.equal(q.rowCount,1);return q.rows[0];
}
test("G3-04A two real disposable tenant pools and independent restricted observations", {timeout:15000},async()=>{
 guard();
 // Run before credential replacement/withdrawal. Existing generation-12 and
 // generation-100 roles allow independent observation without modifying ACLs.
 async function bindings(){
  for(const store of ["current","witness"]){
   assert.deepEqual(await generation(store,"1"),{generation:"12",secret_reference:"fixture-a-12"});
   assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
  }
 }
 await bindings();
 const t=createTracker(),resources=[];
 async function checkout(cfg,s){
  const pool=new Pool({...cfg,max:1,application_name:tagFor(s)});
  const monitor=new Client({...cfg,application_name:"fmr-g3-04a-monitor"});
  const entry={pool,monitor,client:null};resources.push(entry);
  const c=entry.client=await pool.connect();await monitor.connect();
  assert.notEqual(c.processID,monitor.processID);
  const role=(await monitor.query("SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AND NOT pg_has_role(current_user,'pg_signal_backend','MEMBER') AND NOT pg_has_role(current_user,'pg_read_all_stats','MEMBER') AS restricted, rolconnlimit AS quota FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(role,{restricted:true,quota:3});
  const own=await inspect(c,c.processID);
  assert.equal(own.pid,c.processID);
  const handle=t.register(s,own);
  return {...entry,s,own,handle,observe:()=>inspect(monitor,c.processID)};
 }
 try{
  const a=await checkout(tenantConfig("a","a"),binding({generation:"12",login:"fmr_dbt_a"}));
  const b=await checkout(tenantConfig("b","b"),binding({organizationId:"2",locatorId:"locator-b",endpointId:"endpoint-b",generation:"100",database:"fmr_dbt_b_test",login:"fmr_dbt_b"}));
  assert.notEqual(a.own.databaseOid,b.own.databaseOid);
  assert.equal(a.own.epoch,b.own.epoch);
  const v=await t.validate(a.handle,a.s,a.observe);
  assert.equal((await t.validate(b.handle,b.s,b.observe)).status,"identity-matched");
  await assert.rejects(t.validate(a.handle,a.s,b.observe),denied);
  await assert.rejects(t.validate(a.handle,a.s,()=>inspect(b.monitor,a.own.pid)),denied);
  // A label is mutable; a monitor carrying the copied label is still not the tracked session.
  await a.monitor.query("SELECT set_config('application_name',$1,false)",[tagFor(a.s)]);
  await assert.rejects(t.validate(a.handle,a.s,()=>inspect(a.monitor,a.monitor.processID)),denied);
  await a.client.query("SELECT set_config('application_name',$1,false)",["fmr-g3-04a-changed"]);
  await assert.rejects(t.validate(a.handle,a.s,a.observe),denied);
  await a.client.query("SELECT set_config('application_name',$1,false)",[tagFor(a.s)]);
  assert.deepEqual(await t.validate(a.handle,a.s,a.observe),v);
  assert.equal((await b.client.query("SELECT 1 AS ok")).rows[0].ok,1);
  assert.deepEqual(await b.observe(),b.own);
  assert.equal((await a.client.query("SELECT 1 AS ok")).rows[0].ok,1);
  t.forget(a.handle);t.forget(b.handle);assert.equal(t.size(),0);
  await assert.rejects(t.validate(a.handle,a.s,a.observe),denied);
 }finally{
  for(const x of resources){if(x.client)x.client.release();try{await x.pool.end();}finally{await x.monitor.end();}}
 }
 await bindings();
});

"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {createBoundaryModel}=require("../tests/support/dbt-g3-04a2-boundary-model.cjs");
function identity(overrides={}){
 const poolId=randomUUID();
 return {environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",generation:"12",poolId,
 operation:"no-business-operation",database:"fmr_dbt_a_test",databaseOid:"12345",login:"fmr_dbt_a",pid:123,
 backendStart:"1796960400.123456",backendType:"client backend",tag:"fmr:"+poolId+":12",serverAddress:"172.17.0.2",serverPort:5432,epoch:"1796960000.123456",...overrides};
}
function setup(){
 const o=identity(),connection=Object.freeze({}),m=createBoundaryModel(o,connection),h=m.claim();
 const evidence={kind:"self",connection,before:o,atBoundary:o};
 assert.ok(m.fence(h));assert.ok(m.settle(h));
 return {o,connection,m,h,evidence};
}
function requireResult(actual,expected,marker){
 if(actual!==expected)assert.fail(marker);
}
test("A2 reused PID at boundary denies",()=>{
 const {o,m,h,evidence}=setup();
 requireResult(m.assess(h,{...evidence,atBoundary:{...o,backendStart:"1796960400.123457"}}),"denied-identity","DBT_A2_PID_REUSE_VIOLATION");
 assert.equal(m.assess(h,evidence),"inert-self-close-intent");
});
test("A2 unresolved forced boundary denies",()=>{
 const {m,h,evidence}=setup();assert.ok(m.recordInertCancellation(h));
 requireResult(m.assess(h,{...evidence,kind:"forced"}),"quarantine-unproven-boundary","DBT_A2_UNPROVEN_BOUNDARY_VIOLATION");
 assert.equal(m.assess(h,evidence),"inert-self-close-intent");
});
test("A2 competing owner denies",()=>{
 const {m,h,evidence}=setup();
 requireResult(m.claim(),null,"DBT_A2_SINGLE_OWNER_VIOLATION");
 assert.equal(m.assess({},evidence),"denied-owner-or-state");
 assert.equal(m.assess(h,evidence),"inert-self-close-intent");
});
test("A2 escalation order denies",()=>{
 const {m,h,evidence}=setup();
 requireResult(m.assess(h,{...evidence,kind:"forced"}),"denied-escalation-order","DBT_A2_ESCALATION_ORDER_VIOLATION");
 assert.ok(m.recordInertCancellation(h));
 assert.equal(m.assess(h,{...evidence,kind:"forced"}),"quarantine-unproven-boundary");
});
test("A2 inert voluntary closure requires fence settlement and owned object",()=>{
 const o=identity(),connection={},m=createBoundaryModel(o,connection),h=m.claim();
 const e={kind:"self",connection,before:o,atBoundary:o};
 assert.equal(m.assess(h,e),"denied-owner-or-state");
 assert.equal(m.settle(h),false);assert.ok(m.fence(h));
 assert.equal(m.assess(h,e),"denied-settlement-or-connection");
 assert.ok(m.settle(h));assert.equal(m.assess(h,{...e,connection:{}}),"denied-settlement-or-connection");
 assert.equal(m.assess(h,e),"inert-self-close-intent");
 assert.equal(m.assess(h,e),"denied-owner-or-state");
 assert.equal(m.claim(),null);
});
test("A2 exact evidence cannot substitute a peer epoch tag generation or operation",()=>{
 const {o,m,h,evidence}=setup();
 for(const change of [{database:"fmr_dbt_b_test"},{databaseOid:"12346"},{pid:124},{login:"fmr_dbt_b"},
 {organizationId:"2"},{locatorId:"locator-b"},{endpointId:"endpoint-b"},{epoch:"1796960000.123457"},
 {tag:"copied"},{generation:"13"},{operation:randomUUID()},{poolId:randomUUID()},{backendType:"autovacuum worker"}]){
  assert.equal(m.assess(h,{...evidence,atBoundary:{...o,...change}}),"denied-identity");
 }
 assert.equal(m.assess(h,{...evidence,before:null}),"denied-identity");
 assert.equal(m.assess(h,evidence),"inert-self-close-intent");
});
test("A2 old evidence denies even when later observation matches",()=>{
 const {o,m,h,evidence}=setup();
 assert.equal(m.assess(h,{...evidence,before:{...o,backendStart:"1796960400.123457"}}),"denied-identity");
 assert.equal(m.assess(h,evidence),"inert-self-close-intent");
});
// Fixed read-only statement. Never invokes an action function. The timestamp
// predicates are exact server-side text representations, not JS Date values.
const matchSql=`SELECT a.pid,extract(epoch FROM a.backend_start)::text AS "backendStart",
 extract(epoch FROM clock_timestamp())::text AS "observedAt"
 FROM pg_catalog.pg_stat_activity a CROSS JOIN dbt_fixture.identity_marker m
 WHERE a.pid=$1::integer AND extract(epoch FROM a.backend_start)::text=$2
 AND a.datname::text=$3 AND a.datid::text=$4 AND a.usename::text=$5
 AND a.backend_type='client backend' AND a.application_name=$6
 AND extract(epoch FROM pg_postmaster_start_time())::text=$7
 AND inet_server_addr()::text=$8 AND inet_server_port()=$9::integer
 AND m.environment='test' AND m.organization_id::text=$10
 AND m.locator_id=$11 AND m.endpoint_id=$12 AND m.organization_status='active'
 AND current_user=session_user AND a.usename=current_user AND a.datname=current_database()`;
test("A2 real disposable single statement identity matching is read only",{timeout:15000},async()=>{
 const {Client}=require("pg");
 const {guard,tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
 guard();
 async function bindings(){
  for(const store of ["current","witness"]){
   assert.deepEqual(await generation(store,"1"),{generation:"12",secret_reference:"fixture-a-12"});
   assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
  }
 }
 await bindings();
 const clients=[];
 async function connect(key,tag){
  const c=new Client({...tenantConfig(key,key),application_name:tag});clients.push(c);await c.connect();return c;
 }
 try{
  const tag="fmr-a2:"+randomUUID(),a=await connect("a",tag),monitor=await connect("a","fmr-a2-monitor"),peer=await connect("b","fmr-a2-peer");
  assert.notEqual(a.processID,monitor.processID);
  const readOwn=async c=>(await c.query(`SELECT pid,extract(epoch FROM backend_start)::text AS "backendStart",datname::text AS database,
   datid::text AS oid,usename::text AS login,application_name AS tag,
   extract(epoch FROM pg_postmaster_start_time())::text AS epoch,inet_server_addr()::text AS addr,inet_server_port() AS port
   FROM pg_catalog.pg_stat_activity WHERE pid=pg_backend_pid() AND usename=current_user`)).rows[0];
  const o=await readOwn(a),p=await readOwn(peer);
  const args=[o.pid,o.backendStart,o.database,o.oid,o.login,o.tag,o.epoch,o.addr,o.port,"1","locator-a","endpoint-a"];
  const q=await monitor.query(matchSql,args);
  assert.equal(q.rowCount,1);assert.equal(q.rows[0].pid,o.pid);assert.equal(q.rows[0].backendStart,o.backendStart);
  assert.match(q.rows[0].observedAt,/^[0-9]+\.[0-9]{6}$/);
  assert.ok(BigInt(q.rows[0].observedAt.replace(".",""))>=BigInt(o.backendStart.replace(".","")));
  const stale=[...args];const us=BigInt(o.backendStart.replace(".",""))+1n;const raw=us.toString().padStart(7,"0");stale[1]=raw.slice(0,-6)+"."+raw.slice(-6);
  assert.equal((await monitor.query(matchSql,stale)).rowCount,0);
  for(const [i,value] of [[2,p.database],[3,p.oid],[4,p.login],[5,"different"],[6,"1796960000.000001"],[9,"2"],[10,"locator-b"],[11,"endpoint-b"]]){
   const wrong=[...args];wrong[i]=value;assert.equal((await monitor.query(matchSql,wrong)).rowCount,0);
  }
  assert.equal((await peer.query(matchSql,args)).rowCount,0);
  assert.deepEqual(await readOwn(a),o);assert.deepEqual(await readOwn(peer),p);
  assert.equal((await a.query("SELECT 1 AS ok")).rows[0].ok,1);assert.equal((await peer.query("SELECT 1 AS ok")).rows[0].ok,1);
 }finally{await Promise.allSettled(clients.map(c=>c.end()));}
 await bindings();
});

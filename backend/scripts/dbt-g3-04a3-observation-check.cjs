"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {performance}=require("node:perf_hooks");
const {setTimeout:delay}=require("node:timers/promises");
const {createWindow,boundedRead}=require("../tests/support/dbt-g3-04a3-observation-model.cjs");
const baseStamp="1796960401.000000",nextStamp="1796960401.000001";
function identity(overrides={}){
 return {environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",database:"fmr_dbt_a_test",
 databaseOid:"12345",login:"fmr_dbt_a",pid:123,backendStart:"1796960400.123456",backendType:"client backend",
 tag:"fmr-a3-owner",serverAddress:"172.17.0.2",serverPort:5432,epoch:"1796960000.123456",...overrides};
}
function setup(options={}){
 const target=identity(),observer=identity({pid:124,backendStart:"1796960400.123457",tag:"fmr-a3-observer"});
 const w=createWindow({target,observer,baseline:baseStamp,start:100,budget:20,maxAttempts:3,...options});
 return {w,target,observer,evidence:{target,observer,observedAt:nextStamp}};
}
function requireResult(actual,expected,marker){if(actual!==expected)assert.fail(marker);}
test("A3 stale observation denies",()=>{
 const {w,evidence}=setup(),ticket=w.begin(100);
 requireResult(w.record(ticket,{...evidence,observedAt:baseStamp},101),"unresolved-stale","DBT_A3_FRESHNESS_VIOLATION");
 assert.equal(w.summary().capacityRetained,true);
 assert.equal(w.begin(102),null);
});
test("A3 absolute deadline denies",()=>{
 const {w,evidence}=setup(),ticket=w.begin(119);
 requireResult(w.record(ticket,evidence,120),"unresolved-deadline","DBT_A3_DEADLINE_VIOLATION");
 assert.equal(w.summary().capacityRetained,true);
 const x=setup().w;assert.equal(x.begin(120),null);
});
test("A3 non-independent observer denies",()=>{
 const {w,evidence,target}=setup(),ticket=w.begin(100);
 requireResult(w.record(ticket,{...evidence,observer:target},101),"unresolved-observer","DBT_A3_INDEPENDENCE_VIOLATION");
 assert.equal(w.summary().capacityRetained,true);
});
test("A3 wrong physical identity denies",()=>{
 const {w,evidence,target}=setup(),ticket=w.begin(100);
 requireResult(w.record(ticket,{...evidence,target:{...target,backendStart:"1796960400.123458"}},101),"unresolved-identity","DBT_A3_IDENTITY_VIOLATION");
 assert.equal(w.summary().capacityRetained,true);
});
test("A3 invisible row retains capacity",()=>{
 const {w,evidence}=setup();
 assert.equal(w.record(w.begin(100),{...evidence,target:null},101),"unresolved-not-visible");
 requireResult(w.summary().capacityRetained,true,"DBT_A3_QUARANTINE_VIOLATION");
 assert.equal(w.record(w.begin(102),{...evidence,target:null,observedAt:"1796960401.000002"},103),"unresolved-not-visible");
 assert.equal(w.summary().capacityRetained,true);
});
test("A3 exact increasing microseconds and replayed timestamp",()=>{
 const {w,evidence}=setup();
 assert.equal(w.record(w.begin(100),evidence,101),"observed-present");
 assert.equal(w.record(w.begin(102),{...evidence,observedAt:"1796960401.000002"},103),"observed-present");
 assert.equal(w.record(w.begin(104),{...evidence,observedAt:"1796960401.000002"},105),"unresolved-stale");
 assert.equal(w.summary().capacityRetained,true);
});
test("A3 attempts bounded and monotonic clock rollback denies",()=>{
 const {w,evidence}=setup({maxAttempts:2});
 assert.equal(w.record(w.begin(100),evidence,101),"observed-present");
 assert.equal(w.record(w.begin(102),{...evidence,observedAt:"1796960401.000002"},103),"observed-present");
 assert.equal(w.begin(104),null);
 assert.deepEqual(w.summary(),{status:"unresolved-budget",attempts:2,terminal:true,capacityRetained:true});
 const x=setup();assert.equal(x.w.record(x.w.begin(105),x.evidence,104),"unresolved-deadline");
});
test("A3 overlap wrong ticket and late receipt cannot reopen window",()=>{
 const a=setup(),ticket=a.w.begin(100);
 assert.equal(a.w.begin(101),null);assert.equal(a.w.record(ticket,a.evidence,102),"unresolved-overlap");
 const b=setup();b.w.begin(100);assert.equal(b.w.record({},b.evidence,101),"unresolved-ticket");
 const c=setup(),t=c.w.begin(100);assert.equal(c.w.fail(t),"unresolved-read");
 assert.equal(c.w.record(t,c.evidence,101),"unresolved-read");assert.equal(c.w.begin(102),null);
});
test("A3 malformed timestamps and wrong scope remain unresolved",()=>{
 for(const observedAt of [null,1796960401.000001,"1796960401.001","bad"]){
  const {w,evidence}=setup();assert.equal(w.record(w.begin(100),{...evidence,observedAt},101),"unresolved-stale");
 }
 for(const change of [{databaseOid:"12346"},{database:"fmr_dbt_b_test"},{organizationId:"2"},{epoch:"1796960000.123457"},{tag:"changed"},{login:"fmr_dbt_b"},{serverPort:5433},{endpointId:"endpoint-b"},{locatorId:"locator-b"}]){
  const {w,evidence,target}=setup();assert.equal(w.record(w.begin(100),{...evidence,target:{...target,...change}},101),"unresolved-identity");
 }
 const {target,observer}=setup();assert.throws(()=>createWindow({target,observer:{...observer,pid:target.pid},baseline:baseStamp,start:100,budget:20,maxAttempts:3}));
});
test("A3 bounded read timeout retains quarantine without retry or cancellation",async()=>{
 const {w,evidence}=setup(),ticket=w.begin(100);let finish,calls=0;
 const pending=boundedRead(()=>{calls++;return new Promise(resolve=>{finish=resolve;});},15);
 await assert.rejects(pending,/observation read deadline/);
 assert.equal(w.fail(ticket),"unresolved-read");assert.equal(calls,1);assert.equal(w.begin(101),null);
 finish(evidence);await Promise.resolve();assert.equal(w.record(ticket,evidence,102),"unresolved-read");
 assert.equal(w.summary().capacityRetained,true);
 assert.equal(await boundedRead(()=>Promise.resolve(7),1000),7);
 await assert.rejects(boundedRead(()=>Promise.reject(Error("fixture")),1000),/fixture/);
});
// One autocommit read-only statement per observation, same-role visibility only.
// The result includes monitor self-identity even when no target is visible.
const sql=`WITH moment AS MATERIALIZED (SELECT extract(epoch FROM clock_timestamp())::text AS "observedAt")
 SELECT moment."observedAt",m.environment,m.organization_id::text AS "organizationId",m.locator_id AS "locatorId",
 m.endpoint_id AS "endpointId",a.datname::text AS database,a.datid::text AS "databaseOid",a.usename::text AS login,
 a.pid,extract(epoch FROM a.backend_start)::text AS "backendStart",a.backend_type AS "backendType",
 a.application_name AS tag,inet_server_addr()::text AS "serverAddress",inet_server_port() AS "serverPort",
 extract(epoch FROM pg_postmaster_start_time())::text AS epoch
 FROM moment CROSS JOIN dbt_fixture.identity_marker m CROSS JOIN pg_catalog.pg_stat_activity a
 WHERE a.pid IN (pg_backend_pid(),$1::integer) AND current_user=session_user AND a.usename=current_user
 AND a.datname=current_database() AND m.organization_status='active' AND m.environment='test'`;
async function read(c,pid){
 const q=await c.query(sql,[pid]);
 assert.ok(q.rows.length>=1&&q.rows.length<=2);
 const self=q.rows.find(x=>x.pid===c.processID),target=q.rows.find(x=>x.pid===pid);
 assert.ok(self);assert.ok(q.rows.every(x=>x.observedAt===self.observedAt));
 const strip=({observedAt,...tuple})=>tuple;
 return {observer:strip(self),target:target?strip(target):null,observedAt:self.observedAt};
}
test("A3 real disposable independent bounded read-only observations",{timeout:20000},async()=>{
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
  const owner=await connect("a","fmr-a3-owner"),monitor=await connect("a","fmr-a3-monitor"),peer=await connect("b","fmr-a3-peer");
  const restricted=(await monitor.query("SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AND NOT pg_has_role(current_user,'pg_signal_backend','MEMBER') AND NOT pg_has_role(current_user,'pg_read_all_stats','MEMBER') AS restricted, rolconnlimit AS quota FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(restricted,{restricted:true,quota:3});
  const ownerBefore=(await read(owner,owner.processID)).observer,peerBefore=(await read(peer,peer.processID)).observer;
  const baseline=await read(monitor,owner.processID);
  assert.deepEqual(baseline.target,ownerBefore);assert.notEqual(baseline.observer.pid,ownerBefore.pid);
  assert.notEqual(ownerBefore.databaseOid,peerBefore.databaseOid);
  assert.equal(ownerBefore.epoch,peerBefore.epoch);
  const now=()=>Math.floor(performance.now()),start=now(),budget=3000,deadline=start+budget;
  const w=createWindow({target:ownerBefore,observer:baseline.observer,baseline:baseline.observedAt,start,budget,maxAttempts:2});
  for(let i=0;i<2;i++){
   await delay(5);
   const ticket=w.begin(now());assert.ok(ticket);
   const remaining=deadline-now();assert.ok(remaining>0);
   let receipt;
   try{receipt=await boundedRead(()=>read(monitor,owner.processID),Math.min(1000,remaining));}
   catch(e){w.fail(ticket);throw e;}
   assert.equal(w.record(ticket,receipt,now()),"observed-present");
   assert.equal(w.summary().capacityRetained,true);
  }
  assert.equal(w.begin(now()),null);assert.equal(w.summary().status,"unresolved-budget");
  assert.equal((await read(monitor,peer.processID)).target,null);
  assert.equal((await read(peer,owner.processID)).target,null);
  assert.deepEqual((await read(owner,owner.processID)).observer,ownerBefore);
  assert.deepEqual((await read(peer,peer.processID)).observer,peerBefore);
  assert.equal((await owner.query("SELECT 1 AS ok")).rows[0].ok,1);
  assert.equal((await peer.query("SELECT 1 AS ok")).rows[0].ok,1);
 }finally{
  const cleanup=await Promise.allSettled(clients.map(c=>c.end()));
  assert.ok(cleanup.every(x=>x.status==="fulfilled"),"fixture cleanup failed");
 }
 await bindings();
});

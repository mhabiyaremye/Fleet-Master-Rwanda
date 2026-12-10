"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {setTimeout:delay}=require("node:timers/promises");
const {reader,tenantConfig}=require("./dbt-g2-03d2-support.cjs");
const {replacement,use}=require("./dbt-g3-01a-replacement-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const unknown=e=>e.code==="TENANT_COMMIT_UNKNOWN"&&e.message==="Transaction outcome unknown; reconcile before retrying"&&e.cause===undefined;
const duplicate={operationId:"50000000-0000-4000-8000-000000000001",delta:2};
const beforeCommit={operationId:"50000000-0000-4000-8000-000000000002",delta:3};
const afterCommit={operationId:"50000000-0000-4000-8000-000000000003",delta:2};
function barrier(){
 let open;
 const promise=new Promise(resolve=>{open=resolve;});
 return {promise,open};
}
async function bounded(promise,ms){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("fixture barrier deadline")),ms);})]);}
 finally{clearTimeout(timer);}
}
async function fixture(options={}){
 const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true,...options});
 return {...f,async finish(){
  try{assert.equal(f.poolManager.snapshot().leases,0);}
  finally{await f.close();}
  assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
 }};
}
async function using(options,work){
 const f=await fixture(options);
 try{return await work(f);}
 finally{await f.finish();}
}
test("B09 independent runners serialize concurrent durable grants without duplicate mutation",{timeout:20000},async()=>{
 const held=barrier(),release=barrier(),enter=barrier();
 const first=await fixture({afterDurable:async(org,action,pid)=>{
  if(org==="2"&&action==="apply"){held.open(pid);await bounded(release.promise,4000);}
 }});
 let second,p1,p2;
 try{
  second=await fixture({beforeDurable:async(org,action,pid)=>{
   if(org==="2"&&action==="apply")enter.open(pid);
  }});
  const [g1,g2]=await Promise.all([first.prepareDurable("2","apply",duplicate),second.prepareDurable("2","apply",duplicate)]);
  p1=first.executeDurable("2",g1);p1.catch(()=>{});
  const firstPid=await bounded(held.promise,2000);
  p2=second.executeDurable("2",g2);p2.catch(()=>{});
  const secondPid=await bounded(enter.promise,2000);
  assert.notEqual(firstPid,secondPid);
  await use(tenantConfig("b","b"),async c=>{
   const deadline=Date.now()+650;
   for(;;){
    const r=await c.query("SELECT $1::integer = ANY(pg_blocking_pids($2::integer)) AS blocked",[firstPid,secondPid]);
    if(r.rows[0].blocked)break;
    assert.ok(Date.now()<deadline,"independent runner did not wait on first physical transaction");await delay(10);
   }
  });
  release.open();
  assert.deepEqual(await Promise.all([p1,p2]),[{status:"committed",result:"8"},{status:"committed",result:"8"}]);
  assert.equal(first.events.filter(e=>e.startsWith("durable-apply:")).length,1);
  assert.equal(second.events.filter(e=>e.startsWith("durable-apply:")).length,1);
  await assert.rejects(second.durable("2","apply",{...duplicate,delta:3}),denied);
  assert.deepEqual(await second.durable("2","lookup",duplicate),{status:"committed",result:"8"});
 }finally{
  release.open();
  await Promise.allSettled([p1,p2].filter(Boolean));
  await Promise.all([first.finish(),second?.finish()]);
 }
});
test("B09 unknown outcomes fail closed across changed authority and pre-commit failure",{timeout:25000},async()=>{
 await using({failBeforeCommit:true},async f=>{
  await assert.rejects(f.durable("1","apply",beforeCommit),unknown);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,1);
 });
 await using({},async f=>{
  assert.deepEqual(await f.durable("1","lookup",beforeCommit),{status:"not-observed"});
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
 });
 await using({loseCommitAcknowledgement:true},async f=>{
  await assert.rejects(f.durable("1","apply",afterCommit),unknown);
  const priorGrant=await f.prepareDurable("1","lookup",afterCommit);
  f.changeDurableAuthority("1","revoked");
  await assert.rejects(f.executeDurable("1",priorGrant),denied);
  await assert.rejects(f.prepareDurable("1","lookup",afterCommit),denied);
  assert.equal(f.events.filter(e=>e.startsWith("durable-lookup:")).length,0);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,1);
 });
 await using({},async f=>{
  const original=await f.prepareDurable("1","lookup",afterCommit);
  f.changeDurableAuthority("1","second-actor");
  await assert.rejects(f.executeDurable("1",original),denied);
  await assert.rejects(f.durable("1","lookup",afterCommit),denied);
  await assert.rejects(f.durable("1","apply",afterCommit),denied);
 });
 // Independent synthetic authority fixture models the still-authorized original
 // actor; it does not reactivate the revoked session or provide an override.
 await using({},async f=>{
  assert.deepEqual(await f.durable("1","lookup",afterCommit),{status:"committed",result:"12"});
  assert.deepEqual(await f.durable("1","lookup",beforeCommit),{status:"not-observed"});
  assert.deepEqual(await f.durable("2","lookup",afterCommit),{status:"not-observed"});
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
 });
});

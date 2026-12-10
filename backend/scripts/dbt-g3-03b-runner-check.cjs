"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {execFile}=require("node:child_process");
const {promisify}=require("node:util");
const {join}=require("node:path");
const {reader,tenantConfig}=require("./dbt-g2-03d2-support.cjs");
const {replacement}=require("./dbt-g3-01a-replacement-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const unknown=e=>e.code==="TENANT_COMMIT_UNKNOWN"&&e.message==="Transaction outcome unknown; reconcile before retrying"&&e.cause===undefined;
const old={operationId:"30000000-0000-4000-8000-000000000001",delta:2};
const next={operationId:"40000000-0000-4000-8000-000000000001",delta:2};
const absent={operationId:"40000000-0000-4000-8000-000000000002",delta:3};
async function fixture(work,options={}){
 const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true,...options});
 try{return await work(f);}
 finally{
  assert.equal(f.poolManager.snapshot().leases,0);
  await f.close();assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
 }
}
test("DBT-G3-03B final global authority recheck protects durable lookup",{timeout:15000},async()=>{
 await fixture(async f=>{
  const grant=await f.prepareDurable("1","lookup",old);
  let error;
  try{await f.executeDurable("1",grant);}catch(e){error=e;}
  if(!error)assert.fail("DBT_DURABLE_FINAL_AUTHORITY_VIOLATION");
  assert.ok(denied(error));
  assert.equal(f.events.filter(e=>e.startsWith("durable-lookup:")).length,1);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
  await assert.rejects(f.executeDurable("1",grant),denied);
 },{revokeAfterDurable:"1"});
});
test("DBT-G3-03B opaque durable grants, exact request snapshot and denied mutation rollback",{timeout:25000},async()=>{
 await fixture(async f=>{
  for(const req of [{...old,org:"2"},{...old,delta:"2"},{...old,delta:0},{...old,operationId:"bad"}]){
   await assert.rejects(f.prepareDurable("1","lookup",req),denied);
  }
  await assert.rejects(f.prepareDurable("1","delete",old),denied);
  await assert.rejects(f.prepareDurable("1","lookup",old,"proof-2"),denied);
  const changed={...old};
  const grant=await f.prepareDurable("1","lookup",changed);
  changed.delta=9;changed.operationId=absent.operationId;
  assert.deepEqual(await f.executeDurable("1",grant),{status:"committed",result:"2"});
  await assert.rejects(f.executeDurable("1",grant),denied);
  const other=await f.prepareDurable("1","lookup",old);
  await assert.rejects(f.executeDurable("2",other),denied);
  await assert.rejects(f.executeDurable("1",other),denied);
  const wrongMethod=await f.prepareDurable("1","apply",absent);
  await assert.rejects(f.executePrepared("1",wrongMethod),denied);
  await assert.rejects(f.executeDurable("1",wrongMethod),denied);
  const ordinary=await f.prepare("1");
  await assert.rejects(f.executeDurable("1",ordinary),denied);
  assert.deepEqual(await f.durable("2","lookup",old),{status:"not-observed"});
  assert.deepEqual(await f.durable("1","lookup",absent),{status:"not-observed"});
  await assert.rejects(f.durable("1","lookup",{...old,delta:9}),denied);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
 });
 await fixture(async f=>{
  await assert.rejects(f.durable("1","apply",absent),denied);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,1);
 },{revokeAfterDurable:"1"});
 await fixture(async f=>{
  assert.deepEqual(await f.durable("1","lookup",absent),{status:"not-observed"});
 });
});
test("DBT-G3-03B real runner unknown commit, separate process readback and exact replay",{timeout:25000},async()=>{
 await fixture(async f=>{
  await assert.rejects(f.durable("1","apply",next),unknown);
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:1:")).length,1);
 },{loseCommitAcknowledgement:true});
 const result=await promisify(execFile)(process.execPath,[join(__dirname,"dbt-g3-03b-outcome-recovery.cjs")],{env:process.env,timeout:10000});
 assert.equal(result.stdout.trim(),"DBT_SEPARATE_PROCESS_OUTCOME_RECOVERED");
 console.log(result.stdout.trim());
 await fixture(async f=>{
  assert.deepEqual(await f.durable("1","lookup",next),{status:"committed",result:"7"});
  assert.deepEqual(await f.durable("1","apply",next),{status:"committed",result:"7"});
  await assert.rejects(f.durable("1","apply",{...next,delta:3}),denied);
  assert.deepEqual(await f.durable("2","lookup",next),{status:"not-observed"});
  assert.deepEqual(await f.durable("1","apply",absent),{status:"committed",result:"10"});
  assert.deepEqual(await f.durable("2","apply",next),{status:"committed",result:"6"});
  assert.deepEqual(await f.durable("1","lookup",next),{status:"committed",result:"7"});
  assert.deepEqual(await f.durable("2","lookup",next),{status:"committed",result:"6"});
 });
});

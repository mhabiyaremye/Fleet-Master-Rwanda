"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID,createHash}=require("node:crypto");
const {issue,verify,interpret}=require("../tests/support/dbt-g3-04b3-reconciliation-model.cjs");
const confirmed=Object.freeze({operationId:"50000000-0000-4000-8000-000000000003",delta:2});
const absent=Object.freeze({operationId:"60000000-0000-4000-8000-000000000002",delta:1});
const route={environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"13",secretReference:"fixture-a-13",
 membershipId:"7",userId:3,membershipVersion:"1",sessionVersion:"12345678-1234-1234-1234-123456789abc",role:"admin"};
const peer={...route,organizationId:"2",locatorId:"locator-b",endpointId:"endpoint-b",credentialGeneration:"100",secretReference:"fixture-b-100",sessionVersion:"22345678-1234-1234-1234-123456789abc"};
const evidence={status:"identity-matched",action:"lookup",organizationId:"1",generation:"13",operationId:confirmed.operationId,
 requestDigest:createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",2])).digest("hex"),checkoutId:randomUUID(),leaseId:randomUUID()};
const trace={terminal:true,outcome:"unknown",phase:"driver-ack"};
const denied=e=>e.message==="DBT B3 reconciliation denied";
const runnerDenied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const runnerUnknown=e=>e.code==="TENANT_COMMIT_UNKNOWN"&&e.message==="Transaction outcome unknown; reconcile before retrying"&&e.cause===undefined;
function ticket(){return issue(route,confirmed,evidence,trace);}
function mustDeny(fn,marker){try{fn();}catch(e){assert.ok(denied(e));return;}assert.fail(marker);}
test("B3 apply cannot substitute lookup",()=>{
 const t=ticket();mustDeny(()=>verify(t,route,"apply",confirmed),"DBT_B3_LOOKUP_VIOLATION");
 verify(t,route,"lookup",confirmed);
});
test("B3 peer tenant cannot substitute original",()=>{
 const t=ticket();mustDeny(()=>verify(t,{...peer,sessionVersion:route.sessionVersion},"lookup",confirmed),"DBT_B3_TENANT_VIOLATION");
 verify(t,route,"lookup",confirmed);
});
test("B3 actor and authority versions cannot substitute original",()=>{
 const t=ticket();mustDeny(()=>verify(t,{...route,userId:4},"lookup",confirmed),"DBT_B3_ACTOR_VIOLATION");
 for(const change of [{membershipId:"8"},{membershipVersion:"2"},{sessionVersion:randomUUID()}])assert.throws(()=>verify(t,{...route,...change},"lookup",confirmed),denied);
 verify(t,route,"lookup",confirmed);
});
test("B3 operation or payload substitution denies",()=>{
 const t=ticket();mustDeny(()=>verify(t,route,"lookup",{...confirmed,delta:3}),"DBT_B3_REQUEST_VIOLATION");
 assert.throws(()=>verify(t,route,"lookup",{...confirmed,operationId:randomUUID()}),denied);
 verify(t,route,"lookup",confirmed);
});
test("B3 absent outcome must remain unresolved",()=>{
 let actual;try{actual=interpret({status:"not-observed"});}catch{assert.fail("DBT_B3_UNRESOLVED_VIOLATION");}
 if(actual.status!=="unresolved"||Reflect.ownKeys(actual).length!==1)assert.fail("DBT_B3_UNRESOLVED_VIOLATION");
 assert.ok(Object.isFrozen(actual));assert.deepEqual(interpret({status:"committed",result:"12"}),{status:"confirmed",result:"12"});
});
test("B3 receipt evidence and immutable binding reject malformed inputs",()=>{
 for(const bad of [{...trace,terminal:false},{...trace,outcome:"confirmed"},{...trace,phase:"executed"}])assert.throws(()=>issue(route,confirmed,evidence,bad),denied);
 for(const bad of [{...evidence,action:"apply"},{...evidence,organizationId:"2"},{...evidence,generation:"12"},{...evidence,requestDigest:"x"}])assert.throws(()=>issue(route,confirmed,bad,trace),denied);
 const mutableRoute={...route},mutableRequest={...confirmed};
 const t=issue(mutableRoute,mutableRequest,evidence,trace);
 assert.ok(Object.isFrozen(t));assert.deepEqual(Reflect.ownKeys(t),[]);
 mutableRoute.userId=4;mutableRequest.delta=3;
 assert.throws(()=>verify(t,mutableRoute,"lookup",confirmed),denied);
 assert.throws(()=>verify(t,route,"lookup",mutableRequest),denied);
 assert.throws(()=>verify({...t},route,"lookup",confirmed),denied);
 assert.throws(()=>verify(t,route,"lookup",{...confirmed,extra:true}),denied);
 for(const result of [{status:"committed",result:"0"},{status:"committed",result:"9223372036854775808"},{status:"not-observed",result:"12"},{status:"unknown"}])assert.throws(()=>interpret(result),denied);
 verify(t,route,"lookup",confirmed);
});
async function withFixture(options,work){
 const {guard,reader,tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
 const {replacement}=require("./dbt-g3-01a-replacement-support.cjs");
 const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
 guard();
 async function bindings(){for(const store of ["current","witness"]){
  assert.deepEqual(await generation(store,"1"),{generation:"13",secret_reference:"fixture-a-13"});
  assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
 }}
 await bindings();const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true,trackDurableIdentity:true,...options});
 try{return await work(f);}finally{
  try{assert.equal(f.trackedOperations(),0);assert.equal(f.poolManager.snapshot().leases,0);
   assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")||e.startsWith("write:")).length,0);
  }finally{await f.close();}
  assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});await bindings();
 }
}
const calls=f=>f.events.filter(e=>e.startsWith("durable-lookup:"));
async function source(request,fault="lost-ack"){
 return withFixture({reconciliationSource:true,lifecycleFault:fault},async f=>{
  assert.throws(()=>f.unknownTicket());
  const mutable={...request};const g=await f.prepareDurable("1","lookup",mutable);mutable.delta=10;mutable.operationId=randomUUID();
  await assert.rejects(f.executeDurable("1",g),runnerUnknown);
  assert.equal(f.lifecycleEvidence().outcome,"unknown");assert.equal(calls(f).length,1);
  const [before,after,forgotten]=f.identityEvidence();
  assert.deepEqual({...before,phase:"after"},after);assert.equal(after.operationId,request.operationId);
  assert.deepEqual(forgotten,{phase:"forgotten",checkoutId:before.checkoutId});
  return {ticket:f.unknownTicket(),identity:after};
 });
}
test("B3 actual confirmed outcome recovered with fresh authorized lookup",{timeout:30000},async()=>{
 const original=await source(confirmed);
 await withFixture({reconciliationTicket:original.ticket},async f=>{
  assert.deepEqual(await f.reconcile("1",confirmed),{status:"confirmed",result:"12"});
  const [before,after]=f.identityEvidence();
  assert.deepEqual({...before,phase:"after"},after);assert.equal(after.operationId,original.identity.operationId);
  assert.equal(after.requestDigest,original.identity.requestDigest);assert.notEqual(after.checkoutId,original.identity.checkoutId);assert.notEqual(after.leaseId,original.identity.leaseId);
  assert.equal(calls(f).length,1);
 });
});
test("B3 actual absent outcome remains unresolved across fresh lookups",{timeout:30000},async()=>{
 const original=await source(absent,"before-commit-send");
 await withFixture({reconciliationTicket:original.ticket},async f=>{
  for(let i=0;i<2;i++)assert.deepEqual(await f.reconcile("1",absent),{status:"unresolved"});
  assert.equal(calls(f).length,2);assert.notEqual(f.identityEvidence()[0].checkoutId,f.identityEvidence()[3].checkoutId);
 });
});
test("B3 actual wrong tenant operation payload and forged receipt deny before SQL",{timeout:30000},async()=>{
 const original=await source(confirmed);
 await withFixture({reconciliationTicket:original.ticket},async f=>{
  for(const [org,req] of [["2",confirmed],["1",{...confirmed,delta:3}],["1",absent]])await assert.rejects(f.reconcile(org,req),runnerDenied);
  // An apply grant is rejected before any SQL; no apply call reaches PostgreSQL.
  await assert.rejects(f.durable("1","apply",confirmed),runnerDenied);
  assert.equal(calls(f).length,0);assert.deepEqual(f.identityEvidence(),[]);
  assert.deepEqual(await f.reconcile("1",confirmed),{status:"confirmed",result:"12"});
 });
 await withFixture({reconciliationTicket:{}},async f=>{
  await assert.rejects(f.reconcile("1",confirmed),runnerDenied);assert.equal(calls(f).length,0);
 });
});
test("B3 actual revoked or changed authority cannot reconcile",{timeout:45000},async()=>{
 const original=await source(confirmed);
 for(const state of ["revoked","second-actor","new-session","new-membership-version"]){
  await withFixture({reconciliationTicket:original.ticket},async f=>{
   const stale=await f.prepareDurable("1","lookup",confirmed);
   f.changeDurableAuthority("1",state);
   await assert.rejects(f.executeDurable("1",stale),runnerDenied);
   await assert.rejects(f.reconcile("1",confirmed),runnerDenied);
   assert.equal(calls(f).length,0);assert.deepEqual(f.identityEvidence(),[]);
  });
 }
});
test("B3 actual revocation after lookup prevents outcome disclosure",{timeout:30000},async()=>{
 const original=await source(confirmed);
 await withFixture({reconciliationTicket:original.ticket,revokeAfterDurable:"1"},async f=>{
  await assert.rejects(f.reconcile("1",confirmed),runnerDenied);
  assert.equal(calls(f).length,1);assert.equal(f.identityEvidence().length,3);
  await assert.rejects(f.reconcile("1",confirmed),runnerDenied);assert.equal(calls(f).length,1);
 });
});

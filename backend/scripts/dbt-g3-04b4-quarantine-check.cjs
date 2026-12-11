"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID,createHash}=require("node:crypto");
const {issue}=require("../tests/support/dbt-g3-04b3-reconciliation-model.cjs");
const {createQuarantine,authorize,attest}=require("../tests/support/dbt-g3-04b4-quarantine-model.cjs");
const confirmed=Object.freeze({operationId:"50000000-0000-4000-8000-000000000003",delta:2});
const absent=Object.freeze({operationId:"60000000-0000-4000-8000-000000000002",delta:1});
const route={environment:"test",organizationId:"1",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"13",secretReference:"fixture-a-13",
 membershipId:"7",userId:3,membershipVersion:"1",sessionVersion:"12345678-1234-1234-1234-123456789abc",role:"admin"};
const peer={...route,organizationId:"2",locatorId:"locator-b",endpointId:"endpoint-b",credentialGeneration:"100",secretReference:"fixture-b-100",sessionVersion:"22345678-1234-1234-1234-123456789abc"};
const denied=e=>e.message==="DBT B4 quarantine denied";
const runnerDenied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.cause===undefined;
function ticket(request=confirmed,r=route){
 const evidence={status:"identity-matched",action:"lookup",organizationId:r.organizationId,generation:r.credentialGeneration,operationId:request.operationId,
 requestDigest:createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",request.delta])).digest("hex"),checkoutId:randomUUID(),leaseId:randomUUID()};
 return issue(r,request,evidence,{terminal:true,outcome:"unknown",phase:"driver-ack"});
}
function mustDeny(fn,marker){try{fn();}catch(e){assert.ok(denied(e));return;}assert.fail(marker);}
const state=(state,attempts,inFlight=false)=>({state,attempts,inFlight});
function setup(){const q=createQuarantine(),t=ticket(),h=q.register(t);return {q,t,h};}
function proof(a,t,result={status:"confirmed",result:"12"}){authorize(a,t,"lookup");return attest(a,t,result);}
test("B4 duplicate operation ownership denies",()=>{
 const {q,h}=setup();
 mustDeny(()=>q.register(ticket({...confirmed,delta:3},{...route,userId:4})),"DBT_B4_DUPLICATE_VIOLATION");
 assert.equal(q.size(),1);assert.deepEqual(q.snapshot(h),state("quarantined",0));
 q.register(ticket(confirmed,peer));assert.equal(q.size(),2);
});
test("B4 different receipt cannot authorize attempt",()=>{
 const {q,h,t}=setup(),a=q.begin(h);
 mustDeny(()=>authorize(a,ticket(),"lookup"),"DBT_B4_TICKET_VIOLATION");
 q.complete(h,a,proof(a,t));assert.deepEqual(q.snapshot(h),state("resolved",1));
});
test("B4 mutation cannot substitute lookup",()=>{
 const {q,h,t}=setup(),a=q.begin(h);
 mustDeny(()=>authorize(a,t,"apply"),"DBT_B4_LOOKUP_VIOLATION");
 q.complete(h,a,proof(a,t));assert.deepEqual(q.snapshot(h),state("resolved",1));
});
test("B4 stale confirmation cannot resolve new attempt",()=>{
 const {q,h,t}=setup(),a=q.begin(h),p=proof(a,t);
 q.fail(h,a);const b=q.begin(h);const fresh=proof(b,t);
 mustDeny(()=>q.complete(h,b,p),"DBT_B4_FRESHNESS_VIOLATION");
 assert.deepEqual(q.snapshot(h),state("quarantined",2,true));
 assert.deepEqual(q.complete(h,b,fresh),state("resolved",2));
});
test("B4 unresolved evidence cannot clear quarantine",()=>{
 const {q,h,t}=setup(),a=q.begin(h);
 const actual=q.complete(h,a,proof(a,t,{status:"unresolved"}));
 if(actual.state!=="quarantined")assert.fail("DBT_B4_UNRESOLVED_VIOLATION");
 assert.deepEqual(actual,state("quarantined",1));
});
test("B4 forged evidence foreign ownership and overlap deny",()=>{
 const {q,h,t}=setup(),a=q.begin(h),foreign=createQuarantine(),fh=foreign.register(t);
 assert.throws(()=>q.begin(h),denied);assert.throws(()=>q.register({}),denied);
 assert.throws(()=>attest(a,t,{status:"confirmed",result:"12"}),denied);
 const p=proof(a,t);assert.ok(Object.isFrozen(p));assert.deepEqual(Reflect.ownKeys(p),[]);
 assert.throws(()=>authorize(a,t,"lookup"),denied);
 assert.throws(()=>attest(a,t,{status:"confirmed",result:"12"}),denied);
 for(const forged of [{...p},{status:"confirmed",result:"12"},null])assert.throws(()=>q.complete(h,a,forged),denied);
 assert.throws(()=>foreign.complete(fh,a,p),denied);
 assert.throws(()=>q.fail({},a),denied);
 assert.deepEqual(q.complete(h,a,p),state("resolved",1));assert.ok(Object.isFrozen(q.snapshot(h)));
 for(const fn of [()=>q.begin(h),()=>q.complete(h,a,p),()=>q.fail(h,a),()=>q.register(t)])assert.throws(fn,denied);
});
test("B4 bounded records and attempts retain unresolved or resolved tombstones",()=>{
 const q=createQuarantine(2,2),t=ticket(),h=q.register(t),other=ticket(absent),o=q.register(other);
 assert.throws(()=>q.register(ticket(confirmed,peer)),denied);
 for(let n=1;n<=2;n++){const a=q.begin(h);assert.deepEqual(q.fail(h,a),state("quarantined",n));}
 assert.throws(()=>q.begin(h),denied);const a=q.begin(o);
 assert.deepEqual(q.complete(o,a,proof(a,other)),state("resolved",1));
 assert.equal(q.size(),2);assert.throws(()=>q.register(other),denied);assert.throws(()=>q.register(ticket(confirmed,peer)),denied);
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
  await assert.rejects(f.durable("1","lookup",request),e=>e.code==="TENANT_COMMIT_UNKNOWN"&&e.cause===undefined);
  assert.equal(f.lifecycleEvidence().outcome,"unknown");assert.equal(calls(f).length,1);
  const [before,after,forgotten]=f.identityEvidence();assert.deepEqual({...before,phase:"after"},after);
  assert.deepEqual(forgotten,{phase:"forgotten",checkoutId:before.checkoutId});return {ticket:f.unknownTicket(),identity:after};
 });
}
async function lookup(t,a,request,work,extra={}){
 return withFixture({reconciliationTicket:t,quarantineAttempt:a,...extra},async f=>work(f,request));
}
test("B4 actual confirmed reconciliation resolves matching live attempt",{timeout:30000},async()=>{
 const original=await source(confirmed),q=createQuarantine(),h=q.register(original.ticket),a=q.begin(h);
 const second=await source(confirmed);assert.throws(()=>q.register(second.ticket),denied);
 await lookup(original.ticket,a,confirmed,async(f,req)=>{
  const p=await f.reconcile("1",req);assert.deepEqual(Reflect.ownKeys(p),[]);
  assert.equal(calls(f).length,1);const after=f.identityEvidence()[1];
  assert.equal(after.operationId,original.identity.operationId);assert.equal(after.requestDigest,original.identity.requestDigest);
  assert.notEqual(after.checkoutId,original.identity.checkoutId);assert.notEqual(after.leaseId,original.identity.leaseId);
  await assert.rejects(f.reconcile("1",req),runnerDenied);assert.equal(calls(f).length,1);
  assert.deepEqual(q.complete(h,a,p),state("resolved",1));assert.throws(()=>q.begin(h),denied);
 });
});
test("B4 actual missing outcomes retain quarantine with fresh attempts",{timeout:30000},async()=>{
 const original=await source(absent,"before-commit-send"),q=createQuarantine(),h=q.register(original.ticket);let old;
 for(let n=1;n<=2;n++){
  const a=q.begin(h);await lookup(original.ticket,a,absent,async(f,req)=>{
   const p=await f.reconcile("1",req);assert.equal(calls(f).length,1);
   if(old)assert.throws(()=>q.complete(h,a,old),denied);
   assert.deepEqual(q.complete(h,a,p),state("quarantined",n));old=p;
  });
 }
});
test("B4 actual revoked authority before or after lookup retains quarantine",{timeout:30000},async()=>{
 const original=await source(confirmed),q=createQuarantine(),h=q.register(original.ticket);
 for(let n=1;n<=2;n++){
  const a=q.begin(h);await lookup(original.ticket,a,confirmed,async(f,req)=>{
   if(n===1)f.changeDurableAuthority("1","revoked");
   await assert.rejects(f.reconcile("1",req),runnerDenied);assert.equal(calls(f).length,n-1);
   assert.throws(()=>q.complete(h,a,{status:"confirmed",result:"12"}),denied);
   assert.deepEqual(q.fail(h,a),state("quarantined",n));
  },n===2?{revokeAfterDurable:"1"}:{});
 }
});
test("B4 actual mismatched attempt receipt tenant request and apply deny outcome SQL",{timeout:45000},async()=>{
 const original=await source(confirmed),other=await source(absent),q=createQuarantine(),h=q.register(original.ticket),a=q.begin(h);
 await lookup(other.ticket,a,absent,async(f,req)=>{
  await assert.rejects(f.reconcile("1",req),runnerDenied);assert.equal(calls(f).length,0);
 });
 await lookup(original.ticket,a,confirmed,async(f,req)=>{
  for(const [org,bad] of [["2",req],["1",{...req,delta:3}],["1",absent]])await assert.rejects(f.reconcile(org,bad),runnerDenied);
  await assert.rejects(f.durable("1","apply",req),runnerDenied);assert.equal(calls(f).length,0);assert.deepEqual(f.identityEvidence(),[]);
  assert.deepEqual(q.snapshot(h),state("quarantined",1,true));
  assert.deepEqual(q.fail(h,a),state("quarantined",1));
  await assert.rejects(f.reconcile("1",req),runnerDenied);assert.equal(calls(f).length,0);
 });
});

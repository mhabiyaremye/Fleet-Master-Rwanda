"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID,createHash}=require("node:crypto");
const {createOperationTracker}=require("../tests/support/dbt-g3-04b1-operation-tracker.cjs");
const denied=e=>e instanceof Error&&e.message==="DBT B1 operation identity denied";
function setup(){
 const route={environment:"test",organizationId:"2",locatorId:"locator-b",endpointId:"endpoint-b",credentialGeneration:"100",secretReference:"fixture-b-100",
 membershipId:"7",userId:3,membershipVersion:"1",sessionVersion:"22345678-1234-1234-1234-123456789abc",role:"admin"};
 const checkout=Object.freeze({...route,poolId:randomUUID(),checkoutId:randomUUID()});
 const request={operationId:randomUUID(),delta:2};
 const observed={environment:"test",organizationId:"2",locatorId:"locator-b",endpointId:"endpoint-b",
 database:"fmr_dbt_b_test",databaseOid:"12345",login:"fmr_dbt_b",pid:123,backendStart:"1796960400.123456",
 backendType:"client backend",tag:"fmr:"+checkout.poolId+":100",serverAddress:"172.17.0.2",serverPort:5432,epoch:"1796960000.123456"};
 const t=createOperationTracker();t.bind(checkout,route,"lookup",request,observed);
 return {t,checkout,route,request,observed};
}
async function mustDeny(promise,marker){
 try{await promise;}catch(e){assert.ok(denied(e));return;}
 assert.fail(marker);
}
test("B1 operation substitution denies",async()=>{
 const {t,checkout,route,request,observed}=setup();
 await mustDeny(t.verify(checkout,route,"lookup",{...request,operationId:randomUUID()},observed),"DBT_B1_OPERATION_VIOLATION");
 assert.equal((await t.verify(checkout,route,"lookup",request,observed)).operationId,request.operationId);
});
test("B1 actor substitution denies",async()=>{
 const {t,checkout,route,request,observed}=setup();
 await mustDeny(t.verify(checkout,{...route,userId:4},"lookup",request,observed),"DBT_B1_ACTOR_VIOLATION");
 for(const change of [{membershipId:"8"},{membershipVersion:"2"},{sessionVersion:randomUUID()}]){
  await assert.rejects(t.verify(checkout,{...route,...change},"lookup",request,observed),denied);
 }
 assert.equal((await t.verify(checkout,route,"lookup",request,observed)).status,"identity-matched");
});
test("B1 request and action substitution denies",async()=>{
 const {t,checkout,route,request,observed}=setup();
 await mustDeny(t.verify(checkout,route,"lookup",{...request,delta:3},observed),"DBT_B1_REQUEST_VIOLATION");
 await assert.rejects(t.verify(checkout,route,"apply",request,observed),denied);
 assert.equal((await t.verify(checkout,route,"lookup",request,observed)).action,"lookup");
});
test("B1 physical identity cannot substitute PID start database or tag",async()=>{
 const {t,checkout,route,request,observed}=setup();
 for(const change of [{pid:124},{backendStart:"1796960400.123457"},{databaseOid:"12346"},{database:"fmr_dbt_a_test"},{tag:"copied"},{epoch:"1796960000.123457"},{login:"fmr_dbt_a"}]){
  await assert.rejects(t.verify(checkout,route,"lookup",request,{...observed,...change}),/DBT session identity denied/);
 }
 assert.equal((await t.verify(checkout,route,"lookup",request,observed)).status,"identity-matched");
});
test("B1 wrong checkout route or generation denies",async()=>{
 const {t,checkout,route,request,observed}=setup();
 await assert.rejects(t.verify({...checkout},route,"lookup",request,observed),denied);
 for(const change of [{credentialGeneration:"99"},{secretReference:"fixture-b-99"},{environment:"production"},{organizationId:"1"},{locatorId:"locator-a"}]){
  await assert.rejects(t.verify(checkout,{...route,...change},"lookup",request,observed),denied);
 }
 assert.throws(()=>createOperationTracker().bind({...checkout,credentialGeneration:"99"},route,"lookup",request,observed),denied);
});
test("B1 duplicate ownership and forgotten checkout deny",async()=>{
 const {t,checkout,route,request,observed}=setup();
 assert.throws(()=>t.bind(checkout,route,"lookup",request,observed),denied);
 const next=Object.freeze({...checkout,checkoutId:randomUUID()});
 assert.throws(()=>t.bind(next,route,"lookup",request,observed),/DBT session identity denied/);
 const old=await t.verify(checkout,route,"lookup",request,observed);
 const pending=t.verify(checkout,route,"lookup",request,observed);t.forget(checkout);
 await assert.rejects(pending,/DBT session identity denied|DBT B1 operation identity denied/);
 await assert.rejects(t.verify(checkout,route,"lookup",request,observed),denied);assert.equal(t.size(),0);
 t.bind(next,route,"lookup",request,observed);
 const fresh=await t.verify(next,route,"lookup",request,observed);
 assert.notEqual(old.leaseId,fresh.leaseId);assert.notEqual(old.checkoutId,fresh.checkoutId);
 t.forget(next);assert.equal(t.size(),0);
});
test("B1 immutable canonical request and actor snapshots",async()=>{
 const {t,checkout,route,request,observed}=setup(),original={...request},originalRoute={...route};
 request.delta=3;route.userId=4;
 await assert.rejects(t.verify(checkout,originalRoute,"lookup",request,observed),denied);
 await assert.rejects(t.verify(checkout,route,"lookup",original,observed),denied);
 await assert.rejects(t.verify(checkout,originalRoute,"lookup",{...original,extra:1},observed),denied);
 const r=await t.verify(checkout,originalRoute,"lookup",original,observed);
 assert.ok(Object.isFrozen(r));assert.equal(r.requestDigest,createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",2])).digest("hex"));
 assert.equal(Object.hasOwn(r,"sessionVersion"),false);assert.equal(Object.hasOwn(r,"secretReference"),false);
});
test("B1 real B09 runner binds actual checkout and canonical lookup",{timeout:25000},async()=>{
 const {guard,reader,tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
 const {replacement}=require("./dbt-g3-01a-replacement-support.cjs");
 const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
 guard();
 async function bindings(){
  for(const store of ["current","witness"]){
   assert.deepEqual(await generation(store,"1"),{generation:"13",secret_reference:"fixture-a-13"});
   assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
  }
 }
 await bindings();const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true,trackDurableIdentity:true});
 const a={operationId:"50000000-0000-4000-8000-000000000003",delta:2},b={operationId:"50000000-0000-4000-8000-000000000001",delta:2};
 function check(index,org,request,gen,login,db){
  const [before,after,forgotten]=f.identityEvidence().slice(index,index+3);
  assert.equal(before.phase,"before");assert.equal(after.phase,"after");
  assert.deepEqual({...before,phase:"after"},after);assert.deepEqual(forgotten,{phase:"forgotten",checkoutId:before.checkoutId});
  assert.equal(before.status,"identity-matched");assert.equal(before.organizationId,org);assert.equal(before.operationId,request.operationId);
  assert.equal(before.generation,gen);assert.equal(before.login,login);assert.equal(before.database,db);assert.equal(before.action,"lookup");
  assert.equal(before.requestDigest,createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",request.delta])).digest("hex"));
  assert.ok(Number.isInteger(before.pid));assert.match(before.backendStart,/^[0-9]+\.[0-9]{6}$/);
  assert.equal(f.trackedOperations(),0);assert.equal(f.poolManager.snapshot().leases,0);return before;
 }
 try{
  const supplied={...a};const grant=await f.prepareDurable("1","lookup",supplied);supplied.operationId=randomUUID();supplied.delta=3;
  assert.deepEqual(await f.executeDurable("1",grant),{status:"committed",result:"12"});
  const first=check(0,"1",a,"13","fmr_dbt_a_replacement","fmr_dbt_a_test");
  assert.deepEqual(await f.durable("2","lookup",b),{status:"committed",result:"8"});
  const peer=check(3,"2",b,"100","fmr_dbt_b","fmr_dbt_b_test");
  assert.notEqual(first.poolId,peer.poolId);assert.notEqual(first.leaseId,peer.leaseId);
  assert.deepEqual(await f.durable("2","lookup",a),{status:"not-observed"});
  const missing=check(6,"2",a,"100","fmr_dbt_b","fmr_dbt_b_test");
  assert.notEqual(peer.checkoutId,missing.checkoutId);assert.notEqual(peer.leaseId,missing.leaseId);
  assert.deepEqual(await f.durable("1","lookup",a),{status:"committed",result:"12"});
  const again=check(9,"1",a,"13","fmr_dbt_a_replacement","fmr_dbt_a_test");
  assert.notEqual(first.checkoutId,again.checkoutId);assert.notEqual(first.leaseId,again.leaseId);
  const revoked=await f.prepareDurable("1","lookup",a);f.changeDurableAuthority("1","revoked");
  await assert.rejects(f.executeDurable("1",revoked),e=>e.code==="TENANT_ROUTE_DENIED");
  assert.equal(f.identityEvidence().length,12);assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
  assert.equal(f.events.filter(e=>e.startsWith("durable-lookup:")).length,4);
 }finally{
  try{assert.equal(f.trackedOperations(),0);assert.equal(f.poolManager.snapshot().leases,0);}finally{await f.close();}
  assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
 }
 await bindings();
});

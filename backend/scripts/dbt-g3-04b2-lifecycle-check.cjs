"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {createLifecycle}=require("../tests/support/dbt-g3-04b2-lifecycle-model.cjs");
const phases=["attempt","checkout","begun","bound","executed","commit-entered","driver-ack","acknowledged"];
function advance(n){const m=createLifecycle();for(const p of phases.slice(0,n))m.step(p);return m;}
function requireResult(actual,expected,marker){if(actual!==expected)assert.fail(marker);}
function mustDeny(fn,marker){try{fn();}catch(e){assert.equal(e.message,"DBT B2 lifecycle denied");return;}assert.fail(marker);}
test("B2 uncertain commit cannot become denial",()=>{
 for(const n of [6,7]){
  const m=advance(n);requireResult(m.finish(),"unknown","DBT_B2_UNKNOWN_VIOLATION");
  assert.equal(m.snapshot().terminal,true);
 }
});
test("B2 out of order transition denies",()=>{
 const m=advance(2);mustDeny(()=>m.step("commit-entered"),"DBT_B2_ORDER_VIOLATION");
 assert.equal(m.snapshot().phase,"checkout");
});
test("B2 terminal settlement cannot be repeated",()=>{
 const m=advance(6);assert.equal(m.finish(),"unknown");
 mustDeny(()=>m.finish(),"DBT_B2_TERMINAL_VIOLATION");
 assert.throws(()=>m.step("attempt"),/DBT B2 lifecycle denied/);
 assert.equal(m.snapshot().outcome,"unknown");
});
test("B2 all prefixes classify conservatively and snapshots immutable",()=>{
 for(let n=1;n<=8;n++){
  const m=advance(n),expected=n===8?"confirmed":n>=6?"unknown":"denied";
  assert.equal(m.finish(),expected);const s=m.snapshot();
  assert.deepEqual(s.history,phases.slice(0,n));assert.ok(Object.isFrozen(s)&&Object.isFrozen(s.history));
  assert.throws(()=>s.history.push("attempt"));assert.throws(()=>m.step("attempt"));
 }
 assert.throws(()=>createLifecycle().finish());
});
test("B2 duplicate and skipped transitions never advance model",()=>{
 for(let n=0;n<8;n++){
  const m=advance(n),prior=m.snapshot();
  for(const wrong of [...phases,"unknown","rollback","retry"].filter(p=>p!==phases[n])){
   assert.throws(()=>m.step(wrong),/DBT B2 lifecycle denied/);
   assert.deepEqual(m.snapshot(),prior);
  }
 }
});
const confirmed={operationId:"50000000-0000-4000-8000-000000000003",delta:2};
const peer={operationId:"50000000-0000-4000-8000-000000000001",delta:2};
const rollbackRequest={operationId:"60000000-0000-4000-8000-000000000001",delta:1};
const unsentRequest={operationId:"60000000-0000-4000-8000-000000000002",delta:1};
const cases=[
 {fault:"before-begin",n:2,action:"lookup",request:confirmed,outcome:"denied",notes:["injected:before-begin"],identity:0,sql:0},
 {fault:"before-operation",n:4,action:"lookup",request:confirmed,outcome:"denied",notes:["injected:before-operation","rollback-ack"],identity:2,sql:0},
 {fault:"after-operation",n:5,action:"apply",request:rollbackRequest,outcome:"denied",notes:["injected:after-operation","rollback-ack"],identity:3,sql:1,absent:true},
 {fault:"before-commit-send",n:6,action:"apply",request:unsentRequest,outcome:"unknown",notes:["injected:before-commit-send"],identity:3,sql:1,absent:true},
 {fault:"lost-ack",n:7,action:"lookup",request:confirmed,outcome:"unknown",notes:["commit-invoked","injected:lost-ack"],identity:3,sql:1},
 {fault:"none",n:8,action:"lookup",request:confirmed,outcome:"confirmed",notes:["commit-invoked"],identity:3,sql:1}
];
async function bindings(generation){
 for(const store of ["current","witness"]){
  assert.deepEqual(await generation(store,"1"),{generation:"13",secret_reference:"fixture-a-13"});
  assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
 }
}
for(const tc of cases)test("B2 actual runner synthetic "+tc.fault,{timeout:25000},async()=>{
 const {guard,reader,tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
 const {replacement}=require("./dbt-g3-01a-replacement-support.cjs");
 const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
 guard();await bindings(generation);
 async function use(options,work){
  const dual=await reader("current");
  const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true,trackDurableIdentity:true,...options});
  try{await work(f);}finally{
   try{assert.equal(f.trackedOperations(),0);assert.equal(f.poolManager.snapshot().leases,0);}finally{await f.close();}
   assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
  }
 }
 await use({lifecycleFault:tc.fault},async f=>{
  const grant=await f.prepareDurable("1",tc.action,tc.request);
  if(tc.outcome==="confirmed")assert.deepEqual(await f.executeDurable("1",grant),{status:"committed",result:"12"});
  else await assert.rejects(f.executeDurable("1",grant),e=>e.code===(tc.outcome==="unknown"?"TENANT_COMMIT_UNKNOWN":"TENANT_ROUTE_DENIED")&&e.cause===undefined);
  const trace=f.lifecycleEvidence();
  assert.deepEqual(trace,{phase:phases[tc.n-1],terminal:true,outcome:tc.outcome,history:phases.slice(0,tc.n),notes:tc.notes});
  const identity=f.identityEvidence();assert.equal(identity.length,tc.identity);
  if(tc.identity){
   assert.equal(identity[0].operationId,tc.request.operationId);assert.equal(identity[0].organizationId,"1");assert.equal(identity[0].generation,"13");
   assert.equal(identity[0].login,"fmr_dbt_a_replacement");assert.equal(identity[0].action,tc.action);
   if(tc.identity===3)assert.deepEqual({...identity[0],phase:"after"},identity[1]);
   assert.deepEqual(identity.at(-1),{phase:"forgotten",checkoutId:identity[0].checkoutId});
  }
  const calls=()=>f.events.filter(e=>e.startsWith("durable-"));
  assert.equal(calls().length,tc.sql);
  if(tc.sql)assert.equal(calls()[0].split(":")[0],"durable-"+tc.action);
  await assert.rejects(f.executeDurable("1",grant),/DBT B2 lifecycle denied/);
  assert.equal(calls().length,tc.sql);assert.deepEqual(f.lifecycleEvidence(),trace);
 });
 // New independently prepared lookup grants under the original synthetic actor.
 // An absent result is not a rollback certificate or permission to replay.
 await use({},async f=>{
  assert.deepEqual(await f.durable("1","lookup",confirmed),{status:"committed",result:"12"});
  if(tc.absent)assert.deepEqual(await f.durable("1","lookup",tc.request),{status:"not-observed"});
  assert.deepEqual(await f.durable("2","lookup",peer),{status:"committed",result:"8"});
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
 });
 await bindings(generation);
});

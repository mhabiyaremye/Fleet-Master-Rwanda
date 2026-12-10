"use strict";
// Fresh process: only fixed synthetic operation, no mutation or arbitrary SQL.
const assert=require("node:assert/strict");
const {reader,tenantConfig}=require("./dbt-g2-03d2-support.cjs");
const {replacement}=require("./dbt-g3-01a-replacement-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
async function main(){
 const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,durableOutcomes:true});
 try{
  const outcome=await f.durable("1","lookup",{operationId:"40000000-0000-4000-8000-000000000001",delta:2});
  assert.deepEqual(outcome,{status:"committed",result:"7"});
  assert.equal(f.events.filter(e=>e.startsWith("durable-apply:")).length,0);
  assert.equal(f.poolManager.snapshot().leases,0);
 }finally{await f.close();}
 assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
 console.log("DBT_SEPARATE_PROCESS_OUTCOME_RECOVERED");
}
main().catch(()=>{console.error("Disposable outcome recovery failed");process.exitCode=1;});

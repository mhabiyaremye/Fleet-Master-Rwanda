"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {tenantConfig,probe}=require("./dbt-g2-03d2-support.cjs");
const {old,next,replacement,use,manifest,checkManifest,observation,unchanged,deny}=require("./dbt-g3-01a-replacement-support.cjs");
test("DBT-G3-01A actual replacement identity authenticates with exact restricted permissions before publication",{timeout:15000},async()=>{
 const {assertReplacementObservation}=await import("../src/config/replacement-credential-validation.mts");
 await unchanged();
 let replacementBackend;
 await use(tenantConfig("a","a"),async prior=>{
  const reference=await manifest(prior);checkManifest(reference);
  const pid=(await prior.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  await use(replacement(),async c=>{
   replacementBackend=(await c.query("SELECT pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()")).rows[0];
   assert.notEqual(replacementBackend.pid,pid);
   const actual=await observation(c,reference);
   assertReplacementObservation(old,next,next,actual);
   for(const sql of ["UPDATE dbt_fixture.identity_marker SET locator_id='forged'","UPDATE dbt_fixture.memberships SET role='Driver'","CREATE TEMP TABLE dbt_bad(id int)","CREATE TABLE dbt_fixture.bad(id int)","SELECT * FROM public.dbt_public_sentinel","TRUNCATE dbt_fixture.probes","SET ROLE postgres","SET ROLE fmr_dbt_a","SET ROLE fmr_dbt_b"])
    await assert.rejects(c.query(sql),e=>e.code==="42501");
   assert.equal((await prior.query("SELECT 1 AS ok")).rows[0].ok,1);
   assert.equal(await probe("b"),"locator-b");
  });
 });
 assert.ok(replacementBackend);
 await use(replacement(),async observer=>{
  const deadline=Date.now()+1500;
  for(;;){
   const r=await observer.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND backend_start=$2::timestamptz) AS present",[replacementBackend.pid,replacementBackend.started]);
   if(!r.rows[0].present)break;
   assert.ok(Date.now()<deadline,"replacement validation backend did not close");
   await require("node:timers/promises").setTimeout(15);
  }
 });
 await unchanged();
});
test("DBT-G3-01A wrong actual login cannot validate replacement and foreign authentication is denied",{timeout:15000},async()=>{
 const {assertReplacementObservation}=await import("../src/config/replacement-credential-validation.mts");
 await use(tenantConfig("a","a"),async c=>{
  const reference=await manifest(c),actual=await observation(c,reference);
  let rejected=false;
  try{assertReplacementObservation(old,next,next,actual);}catch(e){assert.ok(deny(e));rejected=true;}
  if(!rejected)assert.fail("DBT_REPLACEMENT_LOGIN_BINDING_VIOLATION");
 });
 await assert.rejects(use({...replacement(),password:"ci_only_dbt_a_password"},async()=>{}),e=>e.code==="28P01");
 for(const database of ["fmr_dbt_b_test","fmr_dbt_registry_test","fmr_dbt_restore_test","postgres"])
  await assert.rejects(use({...replacement(),database},async()=>{}),e=>e.code==="42501");
 await assert.rejects(use(tenantConfig("b","a"),async()=>{}),e=>e.code==="42501");
 await unchanged();
});

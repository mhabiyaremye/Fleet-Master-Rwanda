"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {useStore,generation}=require("./dbt-g2-03d2-support.cjs");
const workerA="10000000-0000-4000-8000-000000000001";
const workerB="10000000-0000-4000-8000-000000000002";
const opA="20000000-0000-4000-8000-000000000001";
const opB="20000000-0000-4000-8000-000000000002";
const opC="20000000-0000-4000-8000-000000000003";
function intent(org,op,worker){
 const a=org==="1",t=a?"a":"b",before=a?"12":"100",next=a?"13":"101";
 return [org,op,"locator-"+t,"endpoint-"+t,"fmr_dbt_"+t+"_test",before,next,
  "fixture-"+t+"-"+before,"fixture-"+t+"-"+next,"fmr_dbt_"+t,"fmr_dbt_"+t+"_replacement","synthetic-approval","policy-1",worker];
}
const reserveSql="SELECT dbt_rotation.reserve_intent($1::bigint,$2::uuid,$3,$4,$5,$6::bigint,$7::bigint,$8,$9,$10,$11,$12,$13,$14::uuid) AS ok";
const claimSql="SELECT dbt_rotation.claim_intent($1::bigint,$2::uuid,$3::uuid,$4::bigint,$5::uuid) AS ok";
const prepSql="SELECT dbt_rotation.record_preparation($1::bigint,$2::uuid,$3::uuid,$4::bigint) AS ok";
async function call(c,sql,args){const r=await c.query(sql,args);assert.equal(r.rowCount,1);return r.rows[0].ok;}
async function read(c,org){
 const r=await c.query("SELECT organization_id::text,operation_id::text,environment,locator_id,endpoint_id,database_id,previous_generation::text,next_generation::text,previous_reference,next_reference,previous_login,next_login,approval_reference,policy_version,worker_id::text,fence::text,phase FROM dbt_rotation.intent WHERE organization_id=$1::bigint",[org]);
 return r.rows;
}
async function unchanged(){
 for(const store of ["current","witness"]){
  assert.deepEqual(await generation(store,"1"),{generation:"12",secret_reference:"fixture-a-12"});
  assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
 }
}
test("DBT-G3-01B1 durable exact rotation intent rejects competing operations and direct mutation",{timeout:15000},async()=>{
 await unchanged();
 await useStore("witness","writer",async c=>{
  const args=intent("1",opA,workerA);
  for(const [i,value] of [[2,"wrong-locator"],[3,"wrong-endpoint"],[5,"11"],[6,"14"],[7,"wrong-ref"],[8,args[7]],[10,args[9]],[11,""],[12,null]]){
   const bad=[...args];bad[i]=value;assert.equal(await call(c,reserveSql,bad),false);
  }
  assert.deepEqual(await read(c,"1"),[]);
  await assert.rejects(c.query("INSERT INTO dbt_rotation.intent(organization_id) VALUES(1)"),e=>e.code==="42501");
 });
 const attempts=await Promise.all([[opA,workerA],[opB,workerB]].map(([op,worker])=>
  useStore("witness","writer",c=>call(c,reserveSql,intent("1",op,worker)))));
 assert.equal(attempts.filter(Boolean).length,1);
 const [op,worker]=attempts[0]?[opA,workerA]:[opB,workerB];
 // Fresh connection, not a process-local cache; exact committed record readback.
 await useStore("witness","writer",async c=>{
  assert.deepEqual(await read(c,"1"),[{organization_id:"1",operation_id:op,environment:"test",locator_id:"locator-a",endpoint_id:"endpoint-a",database_id:"fmr_dbt_a_test",previous_generation:"12",next_generation:"13",previous_reference:"fixture-a-12",next_reference:"fixture-a-13",previous_login:"fmr_dbt_a",next_login:"fmr_dbt_a_replacement",approval_reference:"synthetic-approval",policy_version:"policy-1",worker_id:worker,fence:"1",phase:"reserved"}]);
  assert.equal(await call(c,reserveSql,intent("1",op,worker)),false);
  assert.equal(await call(c,reserveSql,intent("2",op,worker)),false);
  await assert.rejects(c.query("UPDATE dbt_rotation.intent SET next_reference='changed'"),e=>e.code==="42501");
  await assert.rejects(c.query("DELETE FROM dbt_rotation.intent"),e=>e.code==="42501");
  const nextWorker=worker===workerA?workerB:workerA;
  assert.equal(await call(c,claimSql,["1",op,worker,"1",nextWorker]),true);
 });
 // New controller connection observes committed recovery ownership.
 const nextWorker=worker===workerA?workerB:workerA;
 await useStore("witness","writer",async c=>{
  const row=(await read(c,"1"))[0];
  assert.equal(row.worker_id,nextWorker);assert.equal(row.fence,"2");
  assert.equal(await call(c,prepSql,["1",op,worker,"1"]),false);
  assert.equal(await call(c,prepSql,["1",op,nextWorker,"2"]),true);
 });
 await useStore("witness","writer",async c=>assert.equal((await read(c,"1"))[0].phase,"preparation_recorded"));
 await useStore("witness","reader",async c=>{
  await assert.rejects(c.query("SELECT * FROM dbt_rotation.intent"),e=>e.code==="42501");
  await assert.rejects(call(c,prepSql,["1",op,worker,"1"]),e=>e.code==="42501");
 });
 await unchanged();
});
test("DBT-G3-01B1 stale fence cannot record preparation after explicit worker recovery",{timeout:15000},async()=>{
 await useStore("witness","writer",async c=>{
  await c.query("BEGIN");
  try{
   assert.equal(await call(c,reserveSql,intent("2",opC,workerA)),true);
   assert.equal(await call(c,claimSql,["2",opC,workerA,"1",workerB]),true);
   assert.equal(await call(c,claimSql,["2",opC,workerA,"1",workerB]),false);
   assert.equal(await call(c,claimSql,["2",opC,workerB,"2",workerA]),true);
   const current=(await read(c,"2"))[0];assert.equal(current.fence,"3");assert.equal(current.worker_id,workerA);
   // ABA: same worker identifier, obsolete fencing token must still fail.
   if(await call(c,prepSql,["2",opC,workerA,"1"]))assert.fail("DBT_ROTATION_STALE_FENCE_VIOLATION");
   assert.equal(await call(c,prepSql,["2",opC,workerB,"3"]),false);
   assert.equal(await call(c,prepSql,["2",opA,workerA,"3"]),false);
   assert.equal((await read(c,"2"))[0].phase,"reserved");
   assert.equal(await call(c,prepSql,["2",opC,workerA,"3"]),true);
   assert.equal(await call(c,prepSql,["2",opC,workerA,"3"]),false);
   assert.equal((await read(c,"2"))[0].phase,"preparation_recorded");
  }finally{await c.query("ROLLBACK");}
 });
 await useStore("witness","writer",async c=>assert.deepEqual(await read(c,"2"),[]));
 await unchanged();
});

"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {useStore,generation,reader,tenantConfig,probe}=require("./dbt-g2-03d2-support.cjs");
const {old,next,replacement,use,manifest,observation}=require("./dbt-g3-01a-replacement-support.cjs");
const publishSql="SELECT dbt_rotation.publish_witness($1::bigint,$2::uuid,$3::uuid,$4::bigint,$5::jsonb) AS ok";
async function intent(c){
 const r=await c.query("SELECT organization_id::text,operation_id::text,worker_id::text,fence::text,phase,publication_evidence,witness_committed_at FROM dbt_rotation.intent WHERE organization_id=1");
 assert.equal(r.rowCount,1);return r.rows[0];
}
async function publish(c,i,e,fence=i.fence){
 const r=await c.query(publishSql,[i.organization_id,i.operation_id,i.worker_id,fence,JSON.stringify(e)]);
 assert.equal(r.rowCount,1);return r.rows[0].ok;
}
async function evidence(){
 const {assertReplacementObservation}=await import("../src/config/replacement-credential-validation.mts");
 const reference=await use(tenantConfig("a","a"),manifest);
 return use(replacement(),async c=>{
  const actual=await observation(c,reference);
  assertReplacementObservation(old,next,next,actual);
  return {environment:actual.environment,organizationId:actual.organizationId,locatorId:actual.locatorId,endpointId:actual.endpointId,database:actual.database,
   credentialGeneration:next.credentialGeneration,secretReference:next.secretReference,login:actual.login,sessionLogin:actual.sessionLogin,organizationStatus:actual.organization_status,
   runtimeRestricted:actual.runtimeRestricted,schemaCompatible:actual.schemaCompatible,authorityImmutable:actual.authorityImmutable,privilegesEquivalent:actual.privilegesEquivalent,probePassed:actual.probePassed};
 });
}
async function binding(store,org,gen,ref){
 assert.deepEqual(await generation(store,org),{generation:gen,secret_reference:ref});
}
test("DBT-G3-01B2A stale witness publication and mismatched evidence denied; transaction rollback atomic",{timeout:15000},async()=>{
 const e=await evidence();
 await binding("current","1","12","fixture-a-12");await binding("witness","1","12","fixture-a-12");
 await useStore("witness","writer",async c=>{
  const i=await intent(c);assert.equal(i.phase,"preparation_recorded");assert.equal(i.fence,"2");
  await assert.rejects(c.query("SELECT dbt_registry.advance_generation(1,'locator-a',12,13,'endpoint-a','fixture-a-13')"),err=>err.code==="42501");
  await c.query("BEGIN");
  try{
   for(const patch of [{login:old.login},{sessionLogin:old.login},{organizationId:"2"},{credentialGeneration:"14"},{secretReference:"wrong-ref"},{probePassed:false},{extra:"unexpected"}])
    assert.equal(await publish(c,i,{...e,...patch}),false);
   if(await publish(c,i,e,"1"))assert.fail("DBT_WITNESS_PUBLICATION_STALE_FENCE_VIOLATION");
   assert.equal(await publish(c,{...i,operation_id:"20000000-0000-4000-8000-000000000099"},e),false);
   assert.equal(await publish(c,i,e),true);
   const r=await intent(c);assert.equal(r.phase,"witness_committed");assert.deepEqual(r.publication_evidence,e);assert.ok(r.witness_committed_at);
   const row=(await c.query("SELECT credential_generation::text AS generation,secret_reference FROM dbt_registry.tenant_registry WHERE organization_id=1")).rows[0];
   assert.deepEqual(row,{generation:"13",secret_reference:"fixture-a-13"});
   assert.equal(await publish(c,i,e),false);
  }finally{await c.query("ROLLBACK");}
 });
 await useStore("witness","writer",async c=>{
  const row=await intent(c);assert.equal(row.phase,"preparation_recorded");assert.equal(row.publication_evidence,null);assert.equal(row.witness_committed_at,null);
 });
 await binding("witness","1","12","fixture-a-12");
});
test("DBT-G3-01B2A committed witness publication is durable and interrupted admission fails closed",{timeout:15000},async()=>{
 const e=await evidence();
 await useStore("witness","writer",async c=>{
  const i=await intent(c);
  await useStore("witness","reader",async denied=>assert.rejects(publish(denied,i,e),err=>err.code==="42501"));
  assert.equal(await publish(c,i,e),true);
 });
 await useStore("witness","writer",async c=>{
  const i=await intent(c);assert.equal(i.phase,"witness_committed");assert.deepEqual(i.publication_evidence,e);assert.ok(i.witness_committed_at);
  assert.equal(await publish(c,i,e),false);
 });
 await binding("witness","1","13","fixture-a-13");await binding("current","1","12","fixture-a-12");
 const dual=await reader("current");
 await assert.rejects(dual.readRegistry("1"),err=>err.code==="TENANT_ROUTE_DENIED");
 const b=await dual.readRegistry("2");assert.equal(b.credentialGeneration,"100");assert.equal(b.secretReference,"fixture-b-100");
 await binding("witness","2","100","fixture-b-100");await binding("current","2","100","fixture-b-100");
 assert.equal(await probe("b"),"locator-b");
 // Old direct login remains valid: application admission denial is NOT
 // credential withdrawal or physical old-session termination.
 assert.equal(await probe("a"),"locator-a");
 assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
});

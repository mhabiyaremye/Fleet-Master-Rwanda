"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {useStore,generation,reader,tenantConfig,probe}=require("./dbt-g2-03d2-support.cjs");
const {replacement,use}=require("./dbt-g3-01a-replacement-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
async function readWitness(org){
 return useStore("witness","reader",async c=>{
  const r=await c.query("SELECT receipt FROM dbt_rotation.committed_receipt WHERE organization_id=$1::bigint",[org]);
  assert.equal(r.rowCount,1);return r.rows[0].receipt;
 });
}
async function readPrimary(org){
 return useStore("current","writer",async c=>{
  const r=await c.query("SELECT binding,receipt FROM dbt_rotation.publication_state WHERE organization_id=$1::bigint",[org]);
  assert.equal(r.rowCount,1);return r.rows[0];
 });
}
async function publishPrimary(receipt){
 return useStore("current","writer",async c=>{
  const r=await c.query("SELECT dbt_rotation.publish_primary($1::jsonb) AS ok",[JSON.stringify(receipt)]);
  assert.equal(r.rowCount,1);return r.rows[0].ok;
 });
}
const adapters={readWitness,readPrimary,publishPrimary};
const old={generation:"12",secret_reference:"fixture-a-12"},next={generation:"13",secret_reference:"fixture-a-13"};
test("DBT-G3-01B2B stale expectation must not reach primary; exact committed witness receipt",{timeout:15000},async()=>{
 const {reconcilePrimary}=await import("../src/config/rotation-primary-reconciliation.mts");
 const receipt=await readWitness("1");
 assert.equal(receipt.fence,"2");assert.equal(receipt.phase,"witness_committed");
 let primaryCalls=0;
 await assert.rejects(reconcilePrimary("test",{...receipt,fence:"1"},{...adapters,readPrimary:async()=>{primaryCalls++;throw Error("unexpected primary access");},publishPrimary:async()=>assert.fail("unexpected publish")}),denied);
 if(primaryCalls!==0)assert.fail("DBT_PRIMARY_RECONCILIATION_STALE_FENCE_VIOLATION");
 for(const patch of [{operationId:"20000000-0000-4000-8000-000000000099"},{nextReference:"wrong-ref"},{nextGeneration:"14"},{nextLogin:"wrong-login"},{extra:"unexpected"}])
  await assert.rejects(reconcilePrimary("test",{...receipt,...patch},{...adapters,readPrimary:async()=>assert.fail("unexpected primary access")}),denied);
 await assert.rejects(reconcilePrimary("test",receipt,{...adapters,readWitness:async()=>null}),denied);
 await useStore("witness","writer",async c=>{
  const newWorker=receipt.workerId.endsWith("1")?"10000000-0000-4000-8000-000000000002":"10000000-0000-4000-8000-000000000001";
  const r=await c.query("SELECT dbt_rotation.claim_intent(1,$1::uuid,$2::uuid,2,$3::uuid) AS ok",[receipt.operationId,receipt.workerId,newWorker]);
  assert.equal(r.rows[0].ok,false);
 });
 await useStore("witness","reader",async c=>await assert.rejects(c.query("SELECT * FROM dbt_rotation.intent"),e=>e.code==="42501"));
 assert.deepEqual(await readWitness("1"),receipt);
 await useStore("current","writer",async c=>{
  await assert.rejects(c.query("SELECT dbt_registry.advance_generation(1,'locator-a',12,13,'endpoint-a','fixture-a-13')"),e=>e.code==="42501");
  await assert.rejects(c.query("INSERT INTO dbt_rotation.publication(organization_id) VALUES(1)"),e=>e.code==="42501");
  await assert.rejects(c.query("UPDATE dbt_registry.tenant_registry SET credential_generation=13"),e=>e.code==="42501");
 });
 await useStore("current","reader",async c=>await assert.rejects(c.query("SELECT dbt_rotation.publish_primary($1::jsonb)",[JSON.stringify(receipt)]),e=>e.code==="42501"));
 for(const patch of [{fence:"1"},{nextReference:"wrong-ref"},{organizationId:"2"},{nextLogin:"wrong-login"},{extra:"unexpected"}])
  assert.equal(await publishPrimary({...receipt,...patch}),false);
 assert.deepEqual(await generation("current","1"),old);assert.equal((await readPrimary("1")).receipt,null);
});
test("DBT-G3-01B2B atomic primary catch-up, uncertain acknowledgement readback and real replacement runner",{timeout:25000},async()=>{
 const {reconcilePrimary}=await import("../src/config/rotation-primary-reconciliation.mts");
 const {resolveTenantRoute}=await import("../src/config/tenant-routing.mts");
 const receipt=await readWitness("1");
 const dual=await reader("current");
 const f=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:replacement,rotationOverlap:true});
 const authority={organizationId:"1",accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};
 const stale=await resolveTenantRoute("test","synthetic","1",{readAuthority:async()=>authority,readRegistry:async()=>({organizationId:"1",environment:"test",status:"ready",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"12",secretReference:"fixture-a-12"})});
 try{
  await assert.rejects(f.execute("1"),denied);assert.equal(f.livePools.length,0);
  assert.equal(await f.execute("2"),"committed");
  await useStore("current","writer",async c=>{
   await c.query("BEGIN");
   try{
    const r=await c.query("SELECT dbt_rotation.publish_primary($1::jsonb) AS ok",[JSON.stringify(receipt)]);
    assert.equal(r.rows[0].ok,true);
    const row=(await c.query("SELECT binding,receipt FROM dbt_rotation.publication_state WHERE organization_id=1")).rows[0];
    assert.equal(row.binding.generation,"13");assert.deepEqual(row.receipt,receipt);
    assert.deepEqual(await generation("current","1"),old);
   }finally{await c.query("ROLLBACK");}
  });
  assert.deepEqual(await generation("current","1"),old);assert.equal((await readPrimary("1")).receipt,null);
  let writes=0;
  await assert.rejects(reconcilePrimary("test",receipt,{...adapters,publishPrimary:async()=>{writes++;throw Error("failed before commit");}}),denied);
  assert.equal(writes,1);assert.equal((await readPrimary("1")).receipt,null);
  assert.equal(await reconcilePrimary("test",receipt,{...adapters,publishPrimary:async r=>{writes++;assert.equal(await publishPrimary(r),true);throw Error("synthetic lost acknowledgement after commit");}}),"committed");
  assert.equal(writes,2);
  assert.equal(await reconcilePrimary("test",receipt,{...adapters,publishPrimary:async()=>assert.fail("already committed must not replay")}),"committed");
  assert.deepEqual(await generation("current","1"),next);assert.deepEqual(await generation("witness","1"),next);
  assert.deepEqual((await readPrimary("1")).receipt,receipt);
  assert.equal(await publishPrimary(receipt),false);
  await assert.rejects(f.poolManager.withPool(stale,async()=>assert.fail("obsolete descriptor admitted")),denied);
  assert.equal(await f.execute("1"),"committed");
  const event=f.events.filter(e=>e.startsWith("write:1:")).at(-1);assert.ok(event);
  const pid=Number(event.split(":")[2]);
  await use(tenantConfig("a","a"),async c=>{
   const r=await c.query("SELECT usename,datname FROM pg_stat_activity WHERE pid=$1",[pid]);
   assert.deepEqual(r.rows,[{usename:"fmr_dbt_a_replacement",datname:"fmr_dbt_a_test"}]);
  });
  assert.equal(await f.execute("2"),"committed");assert.equal(await probe("a"),"dbt-03b1-committed");
  assert.equal(await probe("b"),"dbt-03b1-committed");
  const wrong=await createFixture(tenantConfig,{registryReader:dual.readRegistry,replacementConfig:()=>tenantConfig("a","a")});
  try{
   await assert.rejects(wrong.execute("1"),denied);
   assert.equal(wrong.events.some(e=>e.startsWith("write:1:")),false);
   assert.equal(wrong.poolManager.snapshot().leases,0);
  }finally{await wrong.close();}
  assert.equal(f.poolManager.snapshot().leases,0);
 }finally{await f.close();await Promise.all([probe("a",true),probe("b",true)]);}
 assert.deepEqual(dual.snapshot(),{registryPending:0,witnessPending:0});
 assert.deepEqual(await generation("current","2"),{generation:"100",secret_reference:"fixture-b-100"});
 assert.deepEqual(await generation("witness","2"),{generation:"100",secret_reference:"fixture-b-100"});
 // Old credential direct authentication remains valid; withdrawal is separate.
 assert.equal(await probe("a"),"locator-a");
});

"use strict";
// Executed only by mandatory physical-recovery workflow after actual restore.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {tenantConfig,useStore,advance,reader,generation,probe}=require("./dbt-g2-03d2-support.cjs");
const {createFixture}=require("../tests/support/dbt-03b1-pg-adapter.cjs");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const binding12={generation:"12",secret_reference:"fixture-a-12"};
const binding11={generation:"11",secret_reference:"fixture-a-11"};
test("DBT-G2-03D2 cold real runner admits retained current binding after physical PostgreSQL restart",{timeout:15000},async()=>{
 const current=await reader("current");
 assert.deepEqual(await generation("current","1"),binding12);
 assert.deepEqual(await generation("witness","1"),binding12);
 assert.equal((await current.readRegistry("1")).credentialGeneration,"12");
 const f=await createFixture(tenantConfig,{registryReader:current.readRegistry});
 try{
  assert.equal(await f.execute("1"),"committed");
  assert.equal(await f.execute("2"),"committed");
  assert.equal(await probe("a"),"dbt-03b1-committed");
  assert.equal(await probe("b"),"dbt-03b1-committed");
  assert.equal(f.poolManager.snapshot().leases,0);
 }finally{await f.close();await Promise.all([probe("a",true),probe("b",true)]);}
 assert.deepEqual(current.snapshot(),{registryPending:0,witnessPending:0});
});
test("DBT-G2-03D2 actual obsolete archive denies cold admission and recovers forward without changing witness",{timeout:15000},async()=>{
 const restored=await reader("restored");
 assert.deepEqual(await generation("restored","1"),binding11);
 assert.deepEqual(await generation("witness","1"),binding12);
 assert.deepEqual(await generation("current","1"),binding12);
 await useStore("restored","reader",async c=>{
  await assert.rejects(c.query("UPDATE dbt_registry.tenant_registry SET credential_generation=12"),e=>e.code==="42501");
  await assert.rejects(c.query("SELECT dbt_registry.advance_generation(1,'locator-a',11,12,'endpoint-a','fixture-a-12')"),e=>e.code==="42501");
 });
 const {resolveTenantRoute}=await import("../src/config/tenant-routing.mts");
 const authority={organizationId:"1",accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};
 const obsolete=await resolveTenantRoute("test","synthetic","1",{readAuthority:async()=>authority,readRegistry:async()=>({organizationId:"1",environment:"test",status:"ready",locatorId:"locator-a",endpointId:"endpoint-a",credentialGeneration:"11",secretReference:"fixture-a-11"})});
 const cold=await createFixture(tenantConfig,{registryReader:restored.readRegistry});
 try{
  await assert.rejects(cold.execute("1"),denied);
  await assert.rejects(cold.poolManager.withPool(obsolete,async()=>assert.fail("obsolete pool lease executed")),denied);
  assert.equal(cold.events.length,0);
  assert.equal(cold.livePools.length,0);
  assert.equal(cold.poolManager.snapshot().trackedTenants,0);
  assert.equal(await probe("a"),"locator-a");
  assert.equal(await cold.execute("2"),"committed");
  const peer=cold.events.filter(e=>e.startsWith("write:2:")).at(-1);
  assert.ok(peer);
  // Deliberately explicit synthetic reconciliation of the scratch database.
  await advance("restored");
  assert.deepEqual(await generation("restored","1"),binding12);
  assert.deepEqual(await generation("current","1"),binding12);
  assert.deepEqual(await generation("witness","1"),binding12);
  assert.equal((await restored.readRegistry("1")).credentialGeneration,"12");
  await assert.rejects(cold.poolManager.withPool(obsolete,async()=>assert.fail("obsolete pool lease executed")),denied);
  assert.equal(await cold.execute("1"),"committed");
  assert.equal(await cold.execute("2"),"committed");
  assert.equal(cold.events.filter(e=>e.startsWith("write:2:")).at(-1),peer);
  assert.equal(await probe("a"),"dbt-03b1-committed");
  assert.equal(cold.poolManager.snapshot().leases,0);
 }finally{await cold.close();await Promise.all([probe("a",true),probe("b",true)]);}
 assert.deepEqual(restored.snapshot(),{registryPending:0,witnessPending:0});
});

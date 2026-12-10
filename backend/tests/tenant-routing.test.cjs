"use strict";
const assert = require("node:assert/strict");
const {test} = require("node:test");
const load = () => import("../src/config/tenant-routing.mts");
const proof = "synthetic-session-reference";
const sessionVersion = "12345678-1234-1234-1234-123456789abc";
function fixtures(org = "1") {
  const authority = {organizationId:org, accountStatus:"approved", sessionStatus:"active",
    directoryStatus:"approved", membershipId:"7", userId:3, sessionVersion,
    membershipVersion:"2", role:"Driver"};
  const registry = {organizationId:org, environment:"test", status:"ready",
    locatorId:"locator-"+org, endpointId:"endpoint-"+org,
    credentialGeneration:"1", secretReference:"reference-"+org};
  const calls = [];
  const adapters = {
    async readAuthority(p, o) { calls.push(["authority",p,o]); return authority; },
    async readRegistry(o) { calls.push(["registry",o]); return registry; }
  };
  return {authority,registry,calls,adapters};
}
function denied(error) {
  assert.equal(error.name,"TenantRouteDenied");
  assert.equal(error.code,"TENANT_ROUTE_DENIED");
  assert.equal(error.message,"Tenant routing unavailable or unauthorized");
  assert.equal(error.cause,undefined);
  return true;
}
function observations(route) {
  const {environment,organizationId,locatorId,endpointId,credentialGeneration,
    secretReference,membershipId,userId,membershipVersion,role}=route;
  return {
    secret:{environment,organizationId,locatorId,endpointId,credentialGeneration,secretReference},
    tenant:{environment,organizationId,locatorId,endpointId,membershipId,userId,
      membershipVersion,role,organizationStatus:"active",membershipStatus:"approved"}
  };
}
test("DBT-02A resolves only after authority, returns an immutable snapshot",async()=>{
  const {resolveTenantRoute,assertSecretBinding,assertTenantObservation}=await load();
  const f=fixtures("9007199254740993");
  const route=await resolveTenantRoute("test",proof,f.authority.organizationId,f.adapters);
  assert.deepEqual(f.calls,[["authority",proof,"9007199254740993"],["registry","9007199254740993"]]);
  assert.equal(route.organizationId,"9007199254740993");
  assert.equal(route.userId,3);
  assert.equal(route.membershipId,"7");
  assert.equal(route.sessionVersion,sessionVersion);
  assert.ok(Object.isFrozen(route));
  f.registry.locatorId="changed";
  f.authority.role="admin";
  assert.equal(route.locatorId,"locator-9007199254740993");
  assert.equal(route.role,"Driver");
  const o=observations(route);
  assert.doesNotThrow(()=>assertSecretBinding(route,o.secret));
  assert.doesNotThrow(()=>assertTenantObservation(route,o.tenant));
});
test("DBT-02A rejects malformed organization IDs and proofs before adapter calls",async()=>{
  const {resolveTenantRoute}=await load();
  const f=fixtures();
  for(const org of [null,undefined,1,"0","01","-1","1e2","9223372036854775808","1 ","1\n",{},[]]){
    await assert.rejects(resolveTenantRoute("test",proof,org,f.adapters),denied);
  }
  for(const p of [null,undefined,{},1,"","x".repeat(4097)]){
    await assert.rejects(resolveTenantRoute("test",p,"1",f.adapters),denied);
  }
  await assert.rejects(resolveTenantRoute("unknown",proof,"1",f.adapters),denied);
  assert.deepEqual(f.calls,[]);
});
test("DBT-02A denies forged organization and inactive or invalid authority before registry",async()=>{
  const {resolveTenantRoute}=await load();
  for(const changes of [{organizationId:"2"},{accountStatus:"deactivated"},
    {sessionStatus:"revoked"},{directoryStatus:"pending"},{membershipId:"0"},
    {userId:2147483648},{sessionVersion:"invalid"},{membershipVersion:"01"},{role:"owner"}]){
    const f=fixtures();
    Object.assign(f.authority,changes);
    await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
    assert.deepEqual(f.calls,[["authority",proof,"1"]]);
  }
  const f=fixtures();
  f.adapters.readAuthority=async()=>null;
  await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
  assert.deepEqual(f.calls,[]);
});
test("DBT-02A denies mismatched, stale-shaped and unavailable registry entries",async()=>{
  const {resolveTenantRoute}=await load();
  for(const changes of [{organizationId:"2"},{environment:"staging"},{status:"provisioning"},
    {status:"suspended"},{locatorId:""},{endpointId:"postgresql://bad"},
    {credentialGeneration:"0"},{secretReference:"postgresql://user:secret@host/db"}]){
    const f=fixtures();
    Object.assign(f.registry,changes);
    await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
    assert.equal(f.calls.length,2);
  }
  const f=fixtures();
  f.adapters.readRegistry=async()=>{throw Error("postgresql://user:secret@host/db");};
  await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
  f.adapters.readAuthority=async()=>{throw Error("private token");};
  await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
});
test("DBT-02A denies inherited or accessor adapter fields",async()=>{
  const {resolveTenantRoute}=await load();
  const f=fixtures();
  f.adapters.readAuthority=async()=>Object.create(f.authority);
  await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
  f.adapters.readAuthority=async()=>f.authority;
  let getterCalled=false;
  Object.defineProperty(f.registry,"secretReference",{get(){getterCalled=true;return "reference";}});
  await assert.rejects(resolveTenantRoute("test",proof,"1",f.adapters),denied);
  assert.equal(getterCalled,false);
});
test("DBT-02A denies wrong secret binding and stale credential generation",async()=>{
  const {resolveTenantRoute,assertSecretBinding}=await load();
  const f=fixtures();
  const route=await resolveTenantRoute("test",proof,"1",f.adapters);
  const {secret}=observations(route);
  for(const change of [{environment:"production"},{organizationId:"2"},{locatorId:"other"},
    {endpointId:"other"},{credentialGeneration:"2"},{secretReference:"other"}]){
    assert.throws(()=>assertSecretBinding(route,{...secret,...change}),denied);
  }
  assert.throws(()=>assertSecretBinding(route,null),denied);
  assert.throws(()=>assertSecretBinding({...route},secret),denied);
});
test("DBT-02A denies wrong database marker and revoked or changed local membership",async()=>{
  const {resolveTenantRoute,assertTenantObservation}=await load();
  const f=fixtures();
  const route=await resolveTenantRoute("test",proof,"1",f.adapters);
  const {tenant}=observations(route);
  for(const change of [{environment:"production"},{organizationId:"2"},{locatorId:"other"},
    {endpointId:"other"},{membershipId:"8"},{userId:4},{membershipVersion:"3"},
    {role:"admin"},{organizationStatus:"suspended"},{membershipStatus:"deactivated"}]){
    assert.throws(()=>assertTenantObservation(route,{...tenant,...change}),denied);
  }
  assert.throws(()=>assertTenantObservation(route,null),denied);
  assert.throws(()=>assertTenantObservation({...route},tenant),denied);
});
test("DBT-02A simultaneous independent routes cannot accept each other's observations",async()=>{
  const {resolveTenantRoute,assertSecretBinding,assertTenantObservation}=await load();
  const a=fixtures("1"),b=fixtures("2");
  const [ra,rb]=await Promise.all([resolveTenantRoute("test",proof,"1",a.adapters),
    resolveTenantRoute("test",proof,"2",b.adapters)]);
  const oa=observations(ra),ob=observations(rb);
  assert.notEqual(ra.locatorId,rb.locatorId);
  assert.doesNotThrow(()=>assertTenantObservation(ra,oa.tenant));
  assert.doesNotThrow(()=>assertTenantObservation(rb,ob.tenant));
  assert.throws(()=>assertSecretBinding(ra,ob.secret),denied);
  assert.throws(()=>assertTenantObservation(rb,oa.tenant),denied);
  b.adapters.readRegistry=async()=>{throw Error("B unavailable");};
  await assert.rejects(resolveTenantRoute("test",proof,"2",b.adapters),denied);
  const stillA=await resolveTenantRoute("test",proof,"1",a.adapters);
  assert.equal(stillA.organizationId,"1");
});

test("DBT-G2-03D1 recovery reader rejects divergent retained authority",async()=>{
 const {createRecoveryRegistryReader}=await import("../src/config/recovery-registry-reader.mts");
 const base={...fixtures().registry,credentialGeneration:"10"};
 let current={...base},retained={...base};const calls=[];
 const readCurrent=async()=>{calls.push("registry");return [current];};
 const readRetained=async()=>{calls.push("witness");return [retained];};
 const reader=createRecoveryRegistryReader("test",readCurrent,readRetained,1,1000);
 assert.deepEqual(await reader.readRegistry("1"),base);
 assert.deepEqual(calls,["registry","witness"]);
 current={...base,credentialGeneration:"9"};
 if(await reader.readRegistry("1").then(()=>true,e=>{denied(e);return false;}))
  assert.fail("DBT_RECOVERY_GENERATION_VIOLATION");
 current={...base,credentialGeneration:"11"};
 await assert.rejects(reader.readRegistry("1"),denied);
 current={...base};
 for(const change of [{endpointId:"other-endpoint"},{locatorId:"other-locator"},{secretReference:"other-reference"},{status:"suspended"},{organizationId:"2"},{environment:"staging"}]){
  retained={...base,...change};
  await assert.rejects(reader.readRegistry("1"),denied);
 }
 retained={...base};
 assert.deepEqual(await reader.readRegistry("1"),base);
 assert.deepEqual(reader.snapshot(),{registryPending:0,witnessPending:0});
 assert.throws(()=>createRecoveryRegistryReader("test",readCurrent,readCurrent,1,1000),denied);
});
test("DBT-G2-03D1 recovery reader has no cached fallback during authority failure or cancellation",async()=>{
 const {createRecoveryRegistryReader}=await import("../src/config/recovery-registry-reader.mts");
 const base=fixtures().registry;
 let unavailable=false,missing=false,queries=0;
 const reader=createRecoveryRegistryReader("test",async()=>[base],async()=>{
  queries++;
  if(unavailable)throw Error("synthetic private transport details");
  return missing?[]:[base];
 },1,1000);
 assert.deepEqual(await reader.readRegistry("1"),base);
 unavailable=true;await assert.rejects(reader.readRegistry("1"),denied);
 unavailable=false;missing=true;await assert.rejects(reader.readRegistry("1"),denied);
 missing=false;assert.deepEqual(await reader.readRegistry("1"),base);
 assert.equal(queries,4);
 const c=new AbortController();c.abort();
 await assert.rejects(reader.readRegistry("1",c.signal),denied);
 assert.equal(queries,4);
 assert.deepEqual(reader.snapshot(),{registryPending:0,witnessPending:0});
});

test("DBT-G3-01A replacement evidence requires exact successor and immutable tenant binding",async()=>{
 const {assertReplacementObservation:check}=await import("../src/config/replacement-credential-validation.mts");
 const old={environment:"test",organizationId:"1",locatorId:"loc-a",endpointId:"end-a",database:"db-a",credentialGeneration:"9007199254740992",secretReference:"ref-old",login:"old-login"};
 const next={...old,credentialGeneration:"9007199254740993",secretReference:"ref-new",login:"new-login"};
 const observation={...next,sessionLogin:next.login,runtimeRestricted:true,schemaCompatible:true,authorityImmutable:true,privilegesEquivalent:true,probePassed:true};
 assert.doesNotThrow(()=>check(old,next,next,observation));
 for(const patch of [{credentialGeneration:"9007199254740992"},{credentialGeneration:"9007199254740994"},{credentialGeneration:"01"},{secretReference:old.secretReference},{login:old.login},{organizationId:"2"},{environment:"production"},{locatorId:"other"},{endpointId:"other"},{database:"other"}]){
  const bad={...next,...patch};assert.throws(()=>check(old,bad,bad,{...observation,...patch}),denied);
 }
 for(const patch of [{login:"wrong"},{secretReference:"wrong"},{credentialGeneration:"9007199254740992"},{organizationId:"2"},{database:"wrong"}])
  assert.throws(()=>check(old,next,{...next,...patch},observation),denied);
 for(const patch of [{login:old.login},{sessionLogin:old.login},{runtimeRestricted:false},{schemaCompatible:false},{authorityImmutable:false},{privilegesEquivalent:false},{probePassed:false},{endpointId:"wrong"},{organizationId:"2"}])
  assert.throws(()=>check(old,next,next,{...observation,...patch}),denied);
 assert.throws(()=>check(old,next,next,Object.create(observation)),denied);
 assert.throws(()=>check(old,next,next,{...observation,get login(){throw Error("must not invoke getter");}}),denied);
 const max={...old,credentialGeneration:"9223372036854775807"};
 assert.throws(()=>check(max,{...next,credentialGeneration:"9223372036854775808"},next,observation),denied);
});

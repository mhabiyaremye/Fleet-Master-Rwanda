"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const denied=e=>e.code==="TENANT_ROUTE_DENIED"&&e.message==="Tenant routing unavailable or unauthorized"&&e.cause===undefined;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
async function fixture(options={}){
 const {TenantPoolManager}=await import("../src/config/tenant-pool-manager.mts");
 const {TenantTransactionRunner}=await import("../src/config/tenant-transaction-runner.mts");
 const calls=[],clients=[],pools=[];let now=0;
 const authority={accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"};
 const registry={environment:"test",status:"ready",credentialGeneration:"1"};
 const poolManager=new TenantPoolManager("test",{maxPools:2,maxPoolsPerTenant:1,maxTrackedTenants:8,maxLeases:4,maxLeasesPerTenant:2,connectionsPerPool:2,idleMs:1000,creationMs:1000,registryMs:1000,closeMs:1000,drainMs:1000},{
  async readRegistry(o,s){calls.push("lease-registry:"+o);assert.ok(!s.aborted);return {...registry,organizationId:o,locatorId:"loc-"+o,endpointId:"ep-"+o,secretReference:"ref-"+o+"-"+registry.credentialGeneration};},
  async resolveSecret(r){calls.push("secret:"+r.organizationId);return {...r};},
  async createPool(r){const p={org:r.organizationId,async end(){calls.push("end:"+this.org);}};pools.push(p);return p;}
 });
 const adapters={
  async readAuthority(p,o,s){calls.push("authority:"+o);assert.ok(!s.aborted);return p==="proof"?{...authority,organizationId:o}:null;},
  async readRegistry(o){calls.push("registry:"+o);return {...registry,organizationId:o,locatorId:"loc-"+o,endpointId:"ep-"+o,secretReference:"ref-"+o+"-"+registry.credentialGeneration};},
  async checkout(p){calls.push("checkout:"+p.org);const c={org:p.org,scoped:false,began:false,staged:false,committed:false};clients.push(c);return c;},
  async begin(c,op){calls.push("begin:"+op);assert.ok(clients.includes(c));c.began=true;},
  async observe(c,r){calls.push("observe:"+c.org+":"+c.scoped);assert.ok(c.began);return {...r,organizationId:c.org,organizationStatus:"active",membershipStatus:"approved",runtimeRestricted:true,schemaCompatible:true,scopeOrganizationId:c.scoped?c.org:null,scopeMembershipId:c.scoped?r.membershipId:null};},
  async bindScope(c){calls.push("scope:"+c.org);c.scoped=true;},
  async runProbe(c,op){calls.push("work:"+c.org);assert.ok(c.scoped&&c.began);c.staged=op==="admin-write-probe";},
  async commit(c){calls.push("commit:"+c.org);assert.ok(c.began);c.committed=c.staged;c.began=false;c.scoped=false;return "COMMIT";},
  async rollback(c){calls.push("rollback:"+c.org);c.staged=false;c.began=false;c.scoped=false;return "ROLLBACK";},
  async release(c,destroy){calls.push("release:"+c.org+":"+destroy);c.released=destroy;},
 };
 const runner=new TenantTransactionRunner("test",poolManager,adapters,100,options.deadlineMs??1000,()=>now);
 return {runner,poolManager,adapters,authority,registry,calls,clients,pools,advance(ms){now+=ms;},prepare:(org="1",op="admin-write-probe")=>runner.prepare("proof",org,op),async stop(){poolManager.stop();await tick();}};
}
test("DBT-02C same-client scope and authorization precede work and final recheck precedes commit",async()=>{
 const f=await fixture(),g=await f.prepare();
 assert.ok(Object.isFrozen(g));assert.equal(JSON.stringify(g),"{}");
 assert.equal(await f.runner.execute(g,"proof"),"committed");
 assert.deepEqual(f.calls,["authority:1","registry:1","authority:1","registry:1","lease-registry:1","secret:1","lease-registry:1","checkout:1","begin:admin-write-probe","observe:1:false","scope:1","observe:1:true","authority:1","registry:1","work:1","observe:1:true","authority:1","registry:1","commit:1","release:1:false"]);
 assert.equal(f.clients.length,1);assert.equal(f.clients[0].committed,true);
 assert.equal(f.poolManager.snapshot().leases,0);await f.stop();
});
test("DBT-02C copied, foreign, expired and consumed grants deny before checkout",async()=>{
 const f=await fixture(),other=await fixture(),g=await f.prepare();
 await assert.rejects(other.runner.execute(g,"proof"),denied);
 await assert.rejects(f.runner.execute({...g},"proof"),denied);
 const expired=await f.prepare();f.advance(100);
 await assert.rejects(f.runner.execute(expired,"proof"),denied);
 assert.equal(f.clients.length,0);
 const fresh=await f.prepare();
 await assert.rejects(f.runner.execute(fresh,"bad"),denied);
 await assert.rejects(f.runner.execute(fresh,"proof"),denied);
 assert.equal(f.clients.length,0);await f.stop();await other.stop();
});
test("DBT-02C concurrent replay consumes grant synchronously",async()=>{
 const f=await fixture(),g=await f.prepare(),hold=deferred(),entered=deferred();
 const original=f.adapters.runProbe;
 f.adapters.runProbe=async(c,o)=>{entered.resolve();await hold.promise;await original(c,o);};
 const first=f.runner.execute(g,"proof");await entered.promise;
 await assert.rejects(f.runner.execute(g,"proof"),denied);
 hold.resolve();assert.equal(await first,"committed");assert.equal(f.clients.length,1);await f.stop();
});
test("DBT-02C explicit admin probes only, no caller SQL or non-admin access",async()=>{
 const f=await fixture();
 await assert.rejects(f.prepare("1","SELECT *"),denied);
 assert.deepEqual(f.calls,[]);
 f.authority.role="Driver";await assert.rejects(f.prepare(),denied);
 assert.equal(f.pools.length,0);
 f.authority.role="admin";const g=await f.prepare("1","admin-read-probe");
 assert.equal(await f.runner.execute(g,"proof"),"committed");
 assert.equal(f.clients[0].committed,false);assert.ok(f.calls.includes("begin:admin-read-probe"));await f.stop();
});
test("DBT-02C stale session, membership or registry version denies before pool",async()=>{
 for(const mutate of [f=>f.authority.sessionStatus="revoked",f=>f.authority.membershipVersion="2",f=>f.authority.sessionVersion="22345678-1234-1234-1234-123456789abc",f=>f.registry.credentialGeneration="2"]){
  const f=await fixture(),g=await f.prepare();mutate(f);
  await assert.rejects(f.runner.execute(g,"proof"),denied);assert.equal(f.pools.length,0);await f.stop();
 }
});
test("DBT-02C wrong database marker, role, privilege, schema or dirty scope denies and destroys",async()=>{
 for(const change of [{organizationId:"2"},{locatorId:"other"},{membershipStatus:"deactivated"},{role:"Driver"},{runtimeRestricted:false},{schemaCompatible:false},{scopeOrganizationId:"1"}]){
  const f=await fixture(),g=await f.prepare(),observe=f.adapters.observe;
  f.adapters.observe=async(c,r)=>({...await observe(c,r),...change});
  await assert.rejects(f.runner.execute(g,"proof"),denied);
  assert.ok(!f.calls.includes("work:1"));assert.ok(f.calls.includes("rollback:1"));assert.equal(f.clients[0].released,true);await f.stop();
 }
});
test("DBT-02C scope binding mismatch prevents business operation",async()=>{
 const f=await fixture(),g=await f.prepare();f.adapters.bindScope=async()=>{};
 await assert.rejects(f.runner.execute(g,"proof"),denied);
 assert.ok(!f.calls.includes("work:1"));assert.equal(f.clients[0].released,true);await f.stop();
});
test("DBT-02C revocation or control outage during work rolls back staged mutation",async()=>{
 for(const failure of ["revoked","outage","local"]){
  const f=await fixture(),g=await f.prepare(),work=f.adapters.runProbe;
  f.adapters.runProbe=async(c,o)=>{await work(c,o);if(failure==="revoked")f.authority.sessionStatus="revoked";if(failure==="outage")f.adapters.readAuthority=async()=>{throw Error("private connection string");};if(failure==="local"){const observe=f.adapters.observe;f.adapters.observe=async(c,r)=>({...await observe(c,r),membershipStatus:"deactivated"});}};
  await assert.rejects(f.runner.execute(g,"proof"),denied);assert.equal(f.clients[0].staged,false);assert.equal(f.clients[0].committed,false);assert.ok(!f.calls.includes("commit:1"));await f.stop();
 }
});
test("DBT-02C callback failure and rollback failure discard client without leaking errors",async()=>{
 const f=await fixture(),g=await f.prepare();f.adapters.runProbe=async()=>{throw Error("secret work error");};f.adapters.rollback=async()=>{throw Error("private rollback error");};
 await assert.rejects(f.runner.execute(g,"proof"),denied);assert.equal(f.clients[0].released,true);assert.equal(f.poolManager.snapshot().leases,0);await f.stop();
});
test("DBT-02C commit uncertainty is distinct and never retries or returns success",async()=>{
 for(const mode of ["throw","ROLLBACK"]){
  const f=await fixture(),g=await f.prepare();let count=0;f.adapters.commit=async()=>{count++;if(mode==="throw")throw Error("secret");return mode;};
  await assert.rejects(f.runner.execute(g,"proof"),e=>e.code==="TENANT_COMMIT_UNKNOWN"&&!e.cause);
  assert.equal(count,1);assert.equal(f.clients[0].released,true);assert.ok(!f.calls.includes("rollback:1"));
  await assert.rejects(f.runner.execute(g,"proof"),denied);await f.stop();
 }
});
test("DBT-02C cancellation during work retains lease until settlement and rolls back",async()=>{
 const f=await fixture({deadlineMs:40}),g=await f.prepare(),entered=deferred(),hold=deferred(),aborted=deferred();
 f.adapters.runProbe=async(c,o,signal)=>{signal.addEventListener("abort",()=>aborted.resolve(),{once:true});entered.resolve();await hold.promise;};
 const pending=assert.rejects(f.runner.execute(g,"proof"),denied);await entered.promise;await aborted.promise;
 assert.equal(f.poolManager.snapshot().leases,1);assert.equal(f.clients[0].released,undefined);
 hold.resolve();await pending;assert.ok(f.calls.includes("rollback:1"));assert.equal(f.clients[0].released,true);await f.stop();
});
test("DBT-02C release failure stops admission; confirmed commit remains confirmed",async()=>{
 const f=await fixture(),g=await f.prepare();f.adapters.release=async()=>{throw Error("release");};
 assert.equal(await f.runner.execute(g,"proof"),"committed");assert.equal(f.poolManager.snapshot().stopped,true);
 await assert.rejects(f.runner.execute(await f.prepare(),"proof"),denied);await f.stop();
});
test("DBT-02C concurrent distinct tenants and unavailable B never fall back to A",async()=>{
 const f=await fixture(),a=await f.prepare("1"),b=await f.prepare("2"),checkout=f.adapters.checkout;
 f.adapters.checkout=async p=>{if(p.org==="2")throw Error("B unavailable");return checkout(p);};
 const results=await Promise.allSettled([f.runner.execute(a,"proof"),f.runner.execute(b,"proof")]);
 assert.equal(results[0].status,"fulfilled");assert.equal(results[1].status,"rejected");assert.ok(denied(results[1].reason));
 assert.deepEqual(f.clients.map(c=>c.org),["1"]);assert.ok(!f.calls.includes("work:2"));await f.stop();
});

test("DBT-03B2B2 pre-aborted caller cannot prepare or execute and execute consumes grant",async()=>{
 const f=await fixture(),controller=new AbortController();
 try{
  controller.abort();
  await assert.rejects(f.runner.prepare("proof","1","admin-write-probe",controller.signal),denied);
  assert.deepEqual(f.calls,[]);
  const grant=await f.prepare(),count=f.calls.length;
  await assert.rejects(f.runner.execute(grant,"proof",controller.signal),denied);
  assert.equal(f.calls.length,count);
  await assert.rejects(f.runner.execute(grant,"proof"),denied);
  assert.equal(f.pools.length,0);
  assert.equal(f.poolManager.snapshot().leases,0);
 }finally{await f.stop();}
});
test("DBT-03B2B2 caller abort retains lease until adapter settles then rolls back and destroys", {timeout:3000},async()=>{
 const f=await fixture(),controller=new AbortController(),entered=deferred(),hold=deferred();
 let observed;
 const work=f.adapters.runProbe;
 f.adapters.runProbe=async(c,o,signal)=>{
  await work(c,o);observed=signal;entered.resolve();await hold.promise;
 };
 const pending=f.runner.execute(await f.prepare(),"proof",controller.signal).then(value=>({value}),error=>({error}));
 try{
  await entered.promise;
  controller.abort();
  assert.equal(observed.aborted,true);
  assert.equal(f.poolManager.snapshot().leases,1);
  assert.equal(f.clients[0].released,undefined);
 }finally{hold.resolve();const result=await pending;assert.ok(denied(result.error));await f.stop();}
 assert.equal(f.clients[0].staged,false);
 assert.equal(f.clients[0].committed,false);
 assert.equal(f.clients[0].released,true);
 assert.equal(f.poolManager.snapshot().leases,0);
 assert.ok(!f.calls.includes("commit:1"));
});
test("DBT-03B2B2 caller cancellation at commit preserves confirmed result or reports unknown without retry",async()=>{
 for(const confirmed of [true,false]){
  const f=await fixture(),controller=new AbortController(),commit=f.adapters.commit;let attempts=0;
  f.adapters.commit=async(c,signal)=>{
   attempts++;controller.abort();assert.equal(signal.aborted,true);
   if(confirmed)return commit(c);
   throw Error("synthetic lost commit response");
  };
  try{
   const g=await f.prepare();
   if(confirmed)assert.equal(await f.runner.execute(g,"proof",controller.signal),"committed");
   else await assert.rejects(f.runner.execute(g,"proof",controller.signal),e=>e.code==="TENANT_COMMIT_UNKNOWN"&&!e.cause);
   assert.equal(attempts,1);
   assert.equal(f.clients[0].released,true);
   assert.ok(!f.calls.includes("rollback:1"));
   assert.equal(f.poolManager.snapshot().leases,0);
   await assert.rejects(f.runner.execute(g,"proof"),denied);
  }finally{await f.stop();}
 }
});

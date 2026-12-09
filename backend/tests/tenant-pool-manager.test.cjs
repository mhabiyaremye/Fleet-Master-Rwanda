"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const load=async()=>({...await import("../src/config/tenant-routing.mts"),...await import("../src/config/tenant-pool-manager.mts")});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
const denied=e=>e.code==="TENANT_ROUTE_DENIED" && e.message==="Tenant routing unavailable or unauthorized" && e.cause===undefined;
const limits={maxPools:3,maxPoolsPerTenant:2,maxTrackedTenants:8,maxLeases:4,maxLeasesPerTenant:2,connectionsPerPool:2,idleMs:100,creationMs:1000,registryMs:1000,closeMs:1000,drainMs:1000};
async function fixture(overrides={},adapterOverrides={}){
 const {resolveTenantRoute,TenantPoolManager}=await load();
 const created=[],secrets=[],registry=new Map();let now=0;
 function publish(r){registry.set(r.organizationId,{...r,status:"ready"});}
 const adapters={
  async readRegistry(org,signal){assert.ok(!signal.aborted);return registry.get(org);},
  async resolveSecret(r,signal){secrets.push(r.organizationId);assert.equal(signal.aborted,false);return {...r,credential:"synthetic-only"};},
  async createPool(s,max,signal){assert.equal(max,2);assert.equal(signal.aborted,false);const pool={org:s.organizationId,generation:s.credentialGeneration,closed:0,async end(){this.closed++;}};created.push(pool);return pool;},
  ...adapterOverrides
 };
 async function route(org="1",generation="1",changes={},env="test"){
  const issued=await resolveTenantRoute(env,"proof",org,{
   async readAuthority(){return {organizationId:org,accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"Driver"};},
   async readRegistry(){return {organizationId:org,environment:env,status:"ready",locatorId:"loc-"+org,endpointId:"end-"+org,secretReference:"ref-"+org+"-"+generation,credentialGeneration:generation,...changes};}
  });
  if(env==="test"&&!registry.has(org))publish(issued);
  return issued;
 }
 const manager=new TenantPoolManager("test",{...limits,...overrides},adapters,()=>now);
 return {manager,route,publish,registry,created,secrets,adapters,advance(ms){now+=ms;}};
}
test("DBT-02B single-flight creation and isolated tenant reuse",async()=>{
 const f=await fixture(),a=await f.route(),b=await f.route("2");
 const results=await Promise.all([f.manager.withPool(a,async p=>p.org),f.manager.withPool(a,async p=>p.org),f.manager.withPool(b,async p=>p.org)]);
 assert.deepEqual(results,["1","1","2"]);assert.equal(f.created.length,2);
 assert.equal(f.manager.snapshot().leases,0);
 await f.manager.withPool(await f.route(),async p=>assert.equal(p.org,"1"));
 assert.deepEqual(f.secrets,["1","2"]);
 f.manager.stop();await tick();assert.equal(f.manager.snapshot().pools,0);
 assert.ok(f.created.every(p=>p.closed===1));
});
test("DBT-02B denies forged descriptors, wrong environments and mismatched secrets",async()=>{
 const f=await fixture({}, {async resolveSecret(r){return {...r,organizationId:"2"};}});
 let ran=false;const work=async()=>{ran=true;};
 await assert.rejects(f.manager.withPool({...await f.route()},work),denied);
 await assert.rejects(f.manager.withPool(await f.route("1","1",{},"staging"),work),denied);
 await assert.rejects(f.manager.withPool(await f.route(),work),denied);
 await tick();assert.equal(ran,false);assert.equal(f.created.length,0);assert.equal(f.manager.snapshot().pools,0);
});
test("DBT-02B bounds concurrent leases and pools without queuing overflow",async()=>{
 const f=await fixture({maxPools:2,maxLeases:3}),a=await f.route(),b=await f.route("2"),c=await f.route("3");
 const hold=deferred();const work=async p=>{await hold.promise;return p.org;};
 const x=f.manager.withPool(a,work),y=f.manager.withPool(a,work),z=f.manager.withPool(b,work);
 await tick();assert.equal(f.manager.snapshot().leases,3);assert.equal(f.created.length,2);
 await assert.rejects(f.manager.withPool(a,work),denied);
 await assert.rejects(f.manager.withPool(b,work),denied);
 await assert.rejects(f.manager.withPool(c,work),denied);
 hold.resolve();assert.deepEqual(await Promise.all([x,y,z]),["1","1","2"]);
 await assert.rejects(f.manager.withPool(c,async()=>0),denied);
 f.manager.stop();await tick();
});
test("DBT-02B callback errors release lease and redact adapter errors",async()=>{
 const f=await fixture(),a=await f.route();
 await assert.rejects(f.manager.withPool(a,async()=>{throw Error("credential-secret");}),denied);
 assert.equal(f.manager.snapshot().leases,0);
 assert.equal(await f.manager.withPool(a,async p=>p.org),"1");
 f.manager.stop();await tick();
});
test("DBT-02B rotation drains active old generation, rejects rollback and same-generation conflicts",async()=>{
 const f=await fixture(),old=await f.route(),fresh=await f.route("1","2");
 const hold=deferred(),entered=deferred();
 const active=f.manager.withPool(old,async p=>{entered.resolve();await hold.promise;return p.generation;});
 await entered.promise;f.publish(fresh);
 assert.equal(await f.manager.withPool(fresh,async p=>p.generation),"2");
 assert.equal(f.created[0].closed,0);
 f.publish(old);await assert.rejects(f.manager.withPool(old,async()=>0),denied);
 const conflict=await f.route("1","2",{endpointId:"different"});f.publish(conflict);
 await assert.rejects(f.manager.withPool(conflict,async()=>0),denied);
 const relocated=await f.route("1","3",{locatorId:"different"});f.publish(relocated);
 await assert.rejects(f.manager.withPool(relocated,async()=>0),denied);f.publish(fresh);
 hold.resolve();assert.equal(await active,"1");await tick();assert.equal(f.created[0].closed,1);
 f.manager.stop();await tick();assert.equal(f.manager.snapshot().pools,0);
});
test("DBT-02B idle sweep closes only idle pools and retains generation fence",async()=>{
 const f=await fixture(),a=await f.route("1","2"),b=await f.route("2");
 await f.manager.withPool(a,async()=>0);
 const hold=deferred(),entered=deferred();
 const active=f.manager.withPool(b,async()=>{entered.resolve();await hold.promise;});
 await entered.promise;f.advance(101);f.manager.sweepIdle();await tick();
 assert.equal(f.created[0].closed,1);assert.equal(f.created[1].closed,0);
 const lower=await f.route("1","1");f.publish(lower);
 await assert.rejects(f.manager.withPool(lower,async()=>0),denied);f.publish(a);
 await f.manager.withPool(a,async()=>0);assert.equal(f.created.length,3);
 hold.resolve();await active;f.manager.stop();await tick();
});
test("DBT-02B creation timeout retains reservation until late pool closes",async()=>{
 const late=deferred(),entered=deferred();let signal,closed=0;
 const f=await fixture({maxPools:1,maxPoolsPerTenant:1,maxLeases:2,creationMs:25},{
  async createPool(s,max,abort){signal=abort;entered.resolve();return late.promise;}
 });
 const a=await f.route(),b=await f.route("2");
 const pending=assert.rejects(f.manager.withPool(a,async()=>assert.fail("late work")),denied);
 await entered.promise;await pending;
 assert.equal(signal.aborted,true);assert.equal(f.manager.snapshot().pools,1);
 await assert.rejects(f.manager.withPool(b,async()=>0),denied);
 late.resolve({async end(){closed++;}});await tick();
 assert.equal(closed,1);assert.equal(f.manager.snapshot().pools,0);f.manager.stop();
});
test("DBT-02B rotation cancels pending creation and never delivers late pool",async()=>{
 const late=deferred(),entered=deferred();let closed=0;
 const f=await fixture({}, {async createPool(s){if(s.credentialGeneration==="1"){entered.resolve();return late.promise;}return {async end(){}};}});
 const old=await f.route(),fresh=await f.route("1","2");
 const deniedOld=assert.rejects(f.manager.withPool(old,async()=>assert.fail("old work")),denied);
 await entered.promise;f.publish(fresh);
 await f.manager.withPool(fresh,async()=>0);await deniedOld;
 late.resolve({async end(){closed++;}});await tick();assert.equal(closed,1);
 f.manager.stop();await tick();
});
test("DBT-02B failed close quarantines capacity, other tenant cannot reuse pool",async()=>{
 const f=await fixture({maxPools:2,maxLeases:4},{async createPool(s){return {async end(){if(s.organizationId==="1")throw Error("secret");}};}});
 await f.manager.withPool(await f.route(),async()=>0);
 f.advance(101);f.manager.sweepIdle();await tick();
 assert.equal(f.manager.snapshot().quarantined,1);
 await assert.rejects(f.manager.withPool(await f.route(),async()=>0),denied);
 await f.manager.withPool(await f.route("2"),async()=>0);
 await assert.rejects(f.manager.withPool(await f.route("3"),async()=>0),denied);
 f.manager.stop();await tick();assert.equal(f.manager.snapshot().pools,1);
});
test("DBT-02B close timeout retains capacity until confirmed late completion",async()=>{
 const late=deferred();
 const f=await fixture({closeMs:20},{async createPool(){return {end(){return late.promise;}};}});
 await f.manager.withPool(await f.route(),async()=>0);
 f.manager.stop();await delay(35);
 assert.equal(f.manager.snapshot().quarantined,1);
 late.resolve();await tick();assert.equal(f.manager.snapshot().pools,0);
});
test("DBT-02B stop rejects new work and drains outstanding leases",async()=>{
 const f=await fixture(),a=await f.route(),hold=deferred(),entered=deferred();
 const active=f.manager.withPool(a,async()=>{entered.resolve();await hold.promise;});
 await entered.promise;f.manager.stop();
 await assert.rejects(f.manager.withPool(a,async()=>0),denied);assert.equal(f.created[0].closed,0);
 hold.resolve();await active;await tick();assert.equal(f.created[0].closed,1);
});
test("DBT-02B rejects a reused pool object and bounds tracked tenant fences",async()=>{
 const shared={closed:0,async end(){this.closed++;}};
 const f=await fixture({maxTrackedTenants:2},{async createPool(){return shared;}});
 await f.manager.withPool(await f.route(),async()=>0);
 await assert.rejects(f.manager.withPool(await f.route("2"),async()=>0),denied);
 await tick();assert.equal(shared.closed,0);
 await assert.rejects(f.manager.withPool(await f.route("3"),async()=>0),denied);
 assert.equal(f.manager.snapshot().trackedTenants,2);
 f.manager.stop();await tick();assert.equal(shared.closed,1);
});

test("DBT-03B2B3 drain deadline quarantines unresolved lease until confirmed late closure",{timeout:5000},async()=>{
 const entered=deferred(),hold=deferred(),closing=deferred(),closeEntered=deferred(),notice=deferred();
 let signal,alerts=0;
 const f=await fixture({drainMs:100},{
  onDrainTimeout(){alerts++;notice.resolve();},
  async createPool(s){return {org:s.organizationId,generation:s.credentialGeneration,async end(){
   if(s.organizationId==="1"&&s.credentialGeneration==="1"){closeEntered.resolve();await closing.promise;}
  }};}
 });
 const old=await f.route(),fresh=await f.route("1","2"),peer=await f.route("2");
 const pending=f.manager.withPool(old,async(p,s)=>{signal=s;entered.resolve();await hold.promise;return p.generation;});
 try{
  await entered.promise;f.publish(fresh);
  assert.equal(await f.manager.withPool(fresh,async p=>p.generation),"2");
  assert.equal(f.manager.snapshot().draining,1);
  assert.equal(signal.aborted,false);
  const watchdog=setTimeout(()=>notice.resolve(),1000);
  try{await notice.promise;}finally{clearTimeout(watchdog);}
  if(f.manager.snapshot().quarantined!==1||!signal.aborted||alerts!==1)
   assert.fail("DBT_DRAIN_DEADLINE_VIOLATION");
  assert.equal(f.manager.snapshot().drainTimeouts,1);
  assert.equal(f.manager.snapshot().leases,1);
  assert.equal(f.manager.snapshot().pools,2);
  await assert.rejects(f.manager.withPool(old,async()=>0),denied);
  assert.equal(await f.manager.withPool(peer,async p=>p.org),"2");
  await assert.rejects(f.manager.withPool(await f.route("3"),async()=>0),denied);
  hold.resolve();
  assert.equal(await pending,"1");
  await closeEntered.promise;
  assert.equal(f.manager.snapshot().leases,0);
  assert.equal(f.manager.snapshot().pools,3);
  assert.equal(f.manager.snapshot().closing,1);
  closing.resolve();await tick();
  assert.equal(f.manager.snapshot().pools,2);
  assert.equal(f.manager.snapshot().quarantined,0);
 }finally{hold.resolve();closing.resolve();await pending;f.manager.stop();await tick();}
});
test("DBT-03B2B3 graceful completion before drain deadline does not cancel or alert",{timeout:3000},async()=>{
 const entered=deferred(),hold=deferred();let signal,alerts=0;
 const f=await fixture({drainMs:1000},{onDrainTimeout(){alerts++;}});
 const a=await f.route();
 const pending=f.manager.withPool(a,async(p,s)=>{signal=s;entered.resolve();await hold.promise;return p.org;});
 try{
  await entered.promise;f.manager.stop();
  assert.equal(f.manager.snapshot().draining,1);
  assert.equal(signal.aborted,false);
  await assert.rejects(f.manager.withPool(a,async()=>0),denied);
  hold.resolve();assert.equal(await pending,"1");await tick();
  assert.equal(f.manager.snapshot().pools,0);
  assert.equal(signal.aborted,false);assert.equal(alerts,0);
  assert.equal(f.manager.snapshot().drainTimeouts,0);
 }finally{hold.resolve();await pending;f.manager.stop();}
});

test("DBT-G2-01 exact generation boundaries preserve numerical ordering and retained local fence",{timeout:5000},async()=>{
 const sequences=[["9","10"],["99","100"],["9007199254740991","9007199254740992","9007199254740993"],["9223372036854775806","9223372036854775807"]];
 for(const sequence of sequences){
  const f=await fixture();
  try{
   const peer=await f.route("2","1");
   const peerIdentity=await f.manager.withPool(peer,async p=>p);
   // Test-only fake pool identity; no real database handles escape.
   let prior;
   for(const generation of sequence){
    const current=await f.route("1",generation);f.publish(current);
    let identity;
    try{identity=await f.manager.withPool(current,async p=>p);}
    catch{assert.fail("DBT_GENERATION_ORDER_VIOLATION");}
    assert.equal(identity.generation,generation);
    if(prior){
     assert.notEqual(identity,prior.identity);
     await tick();
     assert.equal(prior.identity.closed,1);
     f.publish(prior.route); // independently exercise retained local floor against a matching synthetic row
     await assert.rejects(f.manager.withPool(prior.route,async()=>assert.fail("stale work admitted")),denied);
     f.publish(current);
    }
    assert.equal(await f.manager.withPool(current,async p=>p),identity);
    for(const changes of [{secretReference:"other-reference"},{endpointId:"other-endpoint"},{locatorId:"other-locator"}]){
     const conflict=await f.route("1",generation,changes);f.publish(conflict);
     await assert.rejects(f.manager.withPool(conflict,async()=>assert.fail("conflicting binding admitted")),denied);
     f.publish(current);
    }
    assert.equal(await f.manager.withPool(peer,async p=>p),peerIdentity);
    assert.equal(f.manager.snapshot().leases,0);
    prior={route:current,identity};
   }
   const low=await f.route("1",sequence[0]);
   f.advance(101);f.manager.sweepIdle();await tick();
   assert.equal(f.manager.snapshot().pools,0);
   const resolved=f.secrets.length;
   f.publish(low);
   await assert.rejects(f.manager.withPool(low,async()=>assert.fail("evicted floor lost")),denied);
   f.publish(prior.route);
   assert.equal(f.secrets.length,resolved);
   assert.equal(await f.manager.withPool(prior.route,async p=>p.generation),sequence.at(-1));
   assert.equal(f.manager.snapshot().trackedTenants,2);
  }finally{f.manager.stop();await tick();}
  assert.equal(f.manager.snapshot().pools,0);
 }
});
test("DBT-G2-01 rejects noncanonical and out-of-range generation values before pool admission",async()=>{
 const f=await fixture();
 try{
  for(const generation of ["0","01","-1","+1","1.0","1e2"," 1","1 ","9223372036854775808","18446744073709551615",9007199254740992,1,1n,null,undefined]){
   await assert.rejects(f.route("1","1",{credentialGeneration:generation}),denied);
  }
  assert.equal(f.secrets.length,0);
  assert.equal(f.manager.snapshot().trackedTenants,0);
  const max=await f.route("1","9223372036854775807");
  assert.equal(await f.manager.withPool(max,async p=>p.generation),"9223372036854775807");
 }finally{f.manager.stop();await tick();}
});

test("DBT-G2-02 rejects stale and unavailable authoritative registry before new or reused pool admission",{timeout:5000},async()=>{
 const f=await fixture(),old=await f.route("1","9"),fresh=await f.route("1","10"),peer=await f.route("2");
 let ran=0;const work=async()=>{ran++;};
 try{
  f.publish(fresh);
  await assert.rejects(f.manager.withPool(old,work),denied);
  assert.equal(f.created.length,0);assert.equal(f.secrets.length,0);
  assert.equal(f.manager.snapshot().trackedTenants,0);
  const p=await f.manager.withPool(fresh,async pool=>pool);
  const peerPool=await f.manager.withPool(peer,async pool=>pool);
  for(const row of [null,{...fresh,status:"suspended"},{...fresh,status:"ready",secretReference:"wrong"},{...fresh,status:"ready",endpointId:"wrong"},{...fresh,status:"ready",locatorId:"wrong"},{...fresh,status:"ready",organizationId:"2"},{...fresh,status:"ready",environment:"staging"},{...fresh,status:"ready",credentialGeneration:10}]){
   f.registry.set("1",row);
   await assert.rejects(f.manager.withPool(fresh,work),denied);
   assert.equal(await f.manager.withPool(peer,async pool=>pool),peerPool);
   assert.equal(f.manager.snapshot().leases,0);
  }
  const read=f.adapters.readRegistry;
  f.adapters.readRegistry=async(org,signal)=>{if(org==="1")throw Error("private registry error");return read(org,signal);};
  await assert.rejects(f.manager.withPool(fresh,work),denied);
  assert.equal(await f.manager.withPool(peer,async pool=>pool),peerPool);
  f.adapters.readRegistry=read;f.publish(fresh);
  assert.equal(await f.manager.withPool(fresh,async pool=>pool),p);
  assert.equal(ran,0);assert.equal(f.created.length,2);
  assert.equal(f.manager.snapshot().pendingRegistryReads,0);
 }finally{f.manager.stop();await tick();}
});
test("DBT-G2-02 registry recheck denies changed binding during asynchronous pool creation",{timeout:5000},async()=>{
 const entered=deferred(),hold=deferred();
 const f=await fixture({},{
  async createPool(s){if(s.organizationId==="1"){entered.resolve();await hold.promise;}return {org:s.organizationId,generation:s.credentialGeneration,async end(){}};}
 });
 const old=await f.route("1","9"),fresh=await f.route("1","10"),peer=await f.route("2");
 let ran=false;
 const pending=f.manager.withPool(old,async()=>{ran=true;}).then(()=>null,e=>e);
 try{
  await entered.promise;f.publish(fresh);
  assert.equal(await f.manager.withPool(peer,async p=>p.org),"2");
  hold.resolve();
  const error=await pending;
  if(ran||!error||!denied(error))assert.fail("DBT_REGISTRY_RECHECK_VIOLATION");
  assert.equal(f.manager.snapshot().leases,0);
  assert.equal(await f.manager.withPool(fresh,async p=>p.generation),"10");
  assert.equal(await f.manager.withPool(peer,async p=>p.org),"2");
  assert.equal(f.manager.snapshot().pendingRegistryReads,0);
 }finally{hold.resolve();await pending;f.manager.stop();await tick();}
});
test("DBT-G2-02 timed out registry read retains bounded lookup capacity until settlement",{timeout:5000},async()=>{
 const held=deferred(),entered=deferred();let signal,readCount=0;
 const f=await fixture({registryMs:50,maxLeasesPerTenant:1});
 const a=await f.route(),b=await f.route("2"),original=f.adapters.readRegistry;
 f.adapters.readRegistry=async(org,s)=>{
  if(org==="1"){readCount++;signal=s;entered.resolve();await held.promise;}
  return original(org,s);
 };
 const pending=f.manager.withPool(a,async()=>assert.fail("timed out work")).then(()=>null,e=>e);
 try{
  await entered.promise;
  assert.ok(denied(await pending));assert.equal(signal.aborted,true);
  assert.equal(f.manager.snapshot().pendingRegistryReads,1);
  await assert.rejects(f.manager.withPool(a,async()=>assert.fail("over capacity work")),denied);
  assert.equal(readCount,1);
  assert.equal(await f.manager.withPool(b,async p=>p.org),"2");
  assert.equal(f.manager.snapshot().pendingRegistryReads,1);
  assert.equal(f.manager.snapshot().leases,0);
  f.adapters.readRegistry=original;held.resolve();await tick();
  assert.equal(f.manager.snapshot().pendingRegistryReads,0);
  assert.equal(await f.manager.withPool(a,async p=>p.org),"1");
 }finally{held.resolve();await pending;f.manager.stop();await tick();}
});
test("DBT-G2-02 timed out final registry read releases reserved lease and never delivers late work",{timeout:5000},async()=>{
 const entered=deferred(),held=deferred();
 const f=await fixture({registryMs:50}),a=await f.route(),original=f.adapters.readRegistry;
 let reads=0,ran=false;
 f.adapters.readRegistry=async(org,s)=>{
  if(++reads===2){entered.resolve();await held.promise;}
  return original(org,s);
 };
 const pending=f.manager.withPool(a,async()=>{ran=true;}).then(()=>null,e=>e);
 try{
  await entered.promise;assert.equal(f.manager.snapshot().leases,1);
  assert.ok(denied(await pending));assert.equal(f.manager.snapshot().leases,0);
  assert.equal(f.manager.snapshot().pendingRegistryReads,1);assert.equal(ran,false);
  held.resolve();await tick();assert.equal(f.manager.snapshot().pendingRegistryReads,0);
  f.adapters.readRegistry=original;
  assert.equal(await f.manager.withPool(a,async p=>p.org),"1");
  assert.equal(ran,false);
 }finally{held.resolve();await pending;f.manager.stop();await tick();}
});

test("DBT-G2-03AB independent managers and simulated restart reject stale generation against shared current registry",{timeout:5000},async()=>{
 const shared=new Map(),reads=[];
 const replica=async name=>fixture({},{
  async readRegistry(org,signal){assert.ok(!signal.aborted);reads.push([name,org]);return shared.get(org);}
 });
 const a=await replica("a"),b=await replica("b");
 let restarted;
 const old=await a.route("1","9"),fresh=await a.route("1","10"),peer=await a.route("2","1");
 const publish=r=>shared.set(r.organizationId,Object.freeze({...r,status:"ready"}));
 publish(old);publish(peer);
 let staleRuns=0;const staleWork=async()=>{staleRuns++;};
 try{
  const oldA=await a.manager.withPool(old,async p=>p);
  const peerA=await a.manager.withPool(peer,async p=>p);
  const peerB=await b.manager.withPool(peer,async p=>p);
  assert.notEqual(peerA,peerB);
  publish(fresh);
  // Replica B has never observed generation 9 or 10 for organization 1.
  const before=b.secrets.length;
  await assert.rejects(b.manager.withPool(old,staleWork),denied);
  assert.equal(b.secrets.length,before);
  await assert.rejects(a.manager.withPool(old,staleWork),denied);
  const [currentA,currentB]=await Promise.all([a,b].map(f=>f.manager.withPool(fresh,async p=>p)));
  assert.equal(currentA.generation,"10");assert.equal(currentB.generation,"10");
  assert.notEqual(currentA,currentB);await tick();assert.equal(oldA.closed,1);
  assert.equal(await a.manager.withPool(peer,async p=>p),peerA);
  assert.equal(await b.manager.withPool(peer,async p=>p),peerB);
  a.manager.stop();await tick();assert.equal(a.manager.snapshot().pools,0);
  restarted=await replica("restart");
  assert.equal(restarted.manager.snapshot().trackedTenants,0);
  await assert.rejects(restarted.manager.withPool(old,staleWork),denied);
  assert.equal(restarted.created.length,0);assert.equal(restarted.secrets.length,0);
  assert.equal(restarted.manager.snapshot().trackedTenants,0);
  assert.equal(await restarted.manager.withPool(fresh,async p=>p.generation),"10");
  assert.equal(await b.manager.withPool(fresh,async p=>p),currentB);
  assert.equal(staleRuns,0);
  for(const f of [a,b,restarted]){
   assert.equal(f.manager.snapshot().leases,0);
   assert.equal(f.manager.snapshot().pendingRegistryReads,0);
  }
  assert.ok(reads.some(([name,org])=>name==="restart"&&org==="1"));
 }finally{for(const f of [a,b,restarted].filter(Boolean))f.manager.stop();await tick();}
 for(const f of [a,b,restarted])assert.equal(f.manager.snapshot().pools,0);
});
test("DBT-G2-03AB cold manager denies unavailable registry and recovers without cached fallback",{timeout:5000},async()=>{
 const shared=new Map();let available=false;
 const a=await fixture({},{
  async readRegistry(org,signal){assert.ok(!signal.aborted);if(!available)throw Error("synthetic authority unavailable");return shared.get(org);}
 });
 const old=await a.route("1","9"),fresh=await a.route("1","10"),peer=await a.route("2","1");
 shared.set("1",{...fresh,status:"ready"});shared.set("2",{...peer,status:"ready"});
 let ran=0;const work=async()=>{ran++;};
 try{
  await assert.rejects(a.manager.withPool(old,work),denied);
  await assert.rejects(a.manager.withPool(fresh,work),denied);
  assert.equal(a.created.length,0);assert.equal(a.secrets.length,0);
  assert.equal(a.manager.snapshot().trackedTenants,0);
  available=true;
  await assert.rejects(a.manager.withPool(old,work),denied);
  const current=await a.manager.withPool(fresh,async p=>p);
  const other=await a.manager.withPool(peer,async p=>p);
  available=false;
  await assert.rejects(a.manager.withPool(fresh,work),denied);
  await assert.rejects(a.manager.withPool(peer,work),denied);
  assert.equal(a.manager.snapshot().leases,0);
  available=true;
  assert.equal(await a.manager.withPool(fresh,async p=>p),current);
  assert.equal(await a.manager.withPool(peer,async p=>p),other);
  // Matching but regressed authority must still fail at a manager with a higher local floor.
  shared.set("1",{...old,status:"ready"});
  await assert.rejects(a.manager.withPool(old,work),denied);
  assert.equal(await a.manager.withPool(peer,async p=>p),other);
  shared.set("1",{...fresh,status:"ready"});
  assert.equal(await a.manager.withPool(fresh,async p=>p),current);
  assert.equal(ran,0);assert.equal(a.created.length,2);
  assert.equal(a.manager.snapshot().pendingRegistryReads,0);
 }finally{a.manager.stop();await tick();}
 assert.equal(a.manager.snapshot().pools,0);
});

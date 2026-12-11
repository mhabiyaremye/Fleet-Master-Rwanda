"use strict";
// Test-only real pg adapter for DBT-03B1. Never imported by application routes.
const {Pool}=require("pg");
function deny(){throw Error("DBT fixture denied");}
function active(signal){if(signal.aborted)deny();}
function single(result){if(result.rowCount!==1)deny();return result.rows[0];}
async function createFixture(config,options={}){
 const {TenantPoolManager}=await import("../../src/config/tenant-pool-manager.mts");
 const {TenantTransactionRunner}=await import("../../src/config/tenant-transaction-runner.mts");
 const registry=new Map(["1","2"].map((org,i)=>[org,{organizationId:org,environment:"test",status:"ready",locatorId:"locator-"+(i?"b":"a"),endpointId:"endpoint-"+(i?"b":"a"),credentialGeneration:"1",secretReference:"fixture-"+(i?"b":"a")}]));
 const authority=new Map(["1","2"].map((org,i)=>[org,{organizationId:org,accountStatus:"approved",sessionStatus:"active",directoryStatus:"approved",membershipId:"7",userId:3,sessionVersion:i?"22345678-1234-1234-1234-123456789abc":"12345678-1234-1234-1234-123456789abc",membershipVersion:"1",role:"admin"}]));
 const bound=new WeakMap(),livePools=[],events=[];
 // Opt-in disposable B1 instrumentation. Default fixtures and runtime runner unchanged.
 const identityTracker=options.trackDurableIdentity?require("./dbt-g3-04b1-operation-tracker.cjs").createOperationTracker():null;
 if(identityTracker&&!options.durableOutcomes)deny();
 // B2 is a single-attempt disposable fixture trace, never a runtime policy.
 const fault=options.lifecycleFault;
 const lifecycle=fault===undefined?null:require("./dbt-g3-04b2-lifecycle-model.cjs").createLifecycle();
 if(lifecycle){
  require("../../scripts/dbt-g2-03d2-support.cjs").guard();
  if(!identityTracker||!["none","before-begin","before-operation","after-operation","before-commit-send","lost-ack"].includes(fault)||
   options.failBeforeCommit||options.loseCommitAcknowledgement||options.beforeDurable||options.afterDurable||options.revokeAfterDurable)deny();
 }
 const reconciliationSource=options.reconciliationSource===true;
 const reconciliationTarget=options.reconciliationTicket!==undefined;
 const reconciliation=reconciliationSource||reconciliationTarget?require("./dbt-g3-04b3-reconciliation-model.cjs"):null;
 if(reconciliation){
  require("../../scripts/dbt-g2-03d2-support.cjs").guard();
  if(!identityTracker||reconciliationSource===reconciliationTarget||
   (reconciliationSource&&!["before-commit-send","lost-ack"].includes(fault))||
   (reconciliationTarget&&lifecycle))deny();
 }
 const quarantineAttempt=options.quarantineAttempt;
 const quarantine=quarantineAttempt!==undefined?require("./dbt-g3-04b4-quarantine-model.cjs"):null;
 if(quarantine&&!reconciliationTarget)deny();
 let originalBinding,unknownTicket;
 const lifecycleNotes=[];
 function inject(point){if(lifecycle&&fault===point){lifecycleNotes.push("injected:"+point);throw Error("synthetic B2 fixture failure");}}
 const {randomUUID}=require("node:crypto");
 const poolIdentity=new WeakMap(),checkoutIdentity=new WeakMap(),tracked=new WeakSet(),identityEvents=[];
 const bindingKeys=["environment","organizationId","locatorId","endpointId","credentialGeneration","secretReference"];
 async function physical(c,signal){
  const r=single(await query(c,`SELECT m.environment,m.organization_id::text AS "organizationId",m.locator_id AS "locatorId",m.endpoint_id AS "endpointId",
   a.datname::text AS database,a.datid::text AS "databaseOid",a.usename::text AS login,a.pid,
   extract(epoch FROM a.backend_start)::text AS "backendStart",a.backend_type AS "backendType",a.application_name AS tag,
   inet_server_addr()::text AS "serverAddress",inet_server_port() AS "serverPort",extract(epoch FROM pg_postmaster_start_time())::text AS epoch
   FROM pg_catalog.pg_stat_activity a CROSS JOIN dbt_fixture.identity_marker m
   WHERE a.pid=pg_backend_pid() AND current_user=session_user AND a.usename=current_user AND a.datname=current_database() AND m.organization_status='active'`,[],signal));
  if(r.pid!==c.processID)deny();
  return r;
 }
 const poolManager=new TenantPoolManager("test",{maxPools:options.rotationOverlap?3:2,maxPoolsPerTenant:options.rotationOverlap?2:1,maxTrackedTenants:2,maxLeases:options.rotationOverlap?3:2,maxLeasesPerTenant:options.rotationOverlap?2:1,connectionsPerPool:1,idleMs:1000,creationMs:2000,registryMs:1000,closeMs:2000,drainMs:options.drainMs??2000},{
  async readRegistry(org,signal){active(signal);return options.registryReader?options.registryReader(org,signal):registry.get(org);},
  onDrainTimeout(){events.push("drain-timeout");},
  async resolveSecret(route,signal){
   active(signal);const t=route.organizationId==="1"?"a":route.organizationId==="2"?"b":null;
   if(!t)deny();
   const replacementRoute=typeof options.replacementConfig==="function"&&t==="a"&&route.credentialGeneration==="13"&&route.secretReference==="fixture-a-13";
   const accepted=replacementRoute|| (options.registryReader
    ? (t==="a"?["9","10","11","12"]:["99","100"]).includes(route.credentialGeneration)&&route.secretReference==="fixture-"+t+"-"+route.credentialGeneration
    : (route.credentialGeneration==="1"&&route.secretReference==="fixture-"+t)||(options.logicalRotation&&route.credentialGeneration==="2"&&route.secretReference==="fixture-"+t+"-2"));
   if(!accepted)deny();
   const selected=options.misroute===t?(t==="a"?"b":"a"):t;
   const connection=replacementRoute&&selected==="a"?options.replacementConfig():config(selected,selected);
   if(options.badPassword===t)connection.password="invalid-ci-password";
   return {...route,connection};
  },
  async createPool(secret,max,signal){
   active(signal);
   const id=identityTracker?Object.freeze({poolId:randomUUID(),...Object.fromEntries(bindingKeys.map(k=>[k,secret[k]]))}):null;
   const pool=new Pool({...secret.connection,max,...(id?{application_name:"fmr:"+id.poolId+":"+id.credentialGeneration}:{})});
   if(id)poolIdentity.set(pool,id);
   // Idle socket errors must not become unhandled events or leak details.
   pool.on("error",()=>{events.push("idle-error");poolManager.stop();});
   livePools.push(pool);return pool;
  }
 },options.clock);
 async function query(client,sql,args,signal){active(signal);const r=await client.query(sql,args);active(signal);return r;}
 const adapters={
  async readAuthority(proof,org,signal){active(signal);return proof==="proof-"+org?{...authority.get(org)}:null;},
  async readRegistry(org,signal){active(signal);return options.registryReader?options.registryReader(org,signal):registry.get(org);},
  async checkout(pool,signal){
   active(signal);let c;
   try{c=await pool.connect();}
   catch(error){
    if(options.observeCheckoutError)events.push(error?.code==="53300"?"checkout-capacity-denied":"checkout-other-error");
    throw error;
   }
   if(signal.aborted){c.release(true);deny();}
   if(identityTracker){
    const meta=poolIdentity.get(pool);
    if(!meta){c.release();deny();}
    checkoutIdentity.set(c,Object.freeze({...meta,checkoutId:randomUUID()}));
   }
   if(lifecycle)lifecycle.step("checkout");
   return c;
  },
  async begin(c,op,signal){
   // Read-only authorization locking intentionally deferred to DBT-03B2.
   if(op!=="admin-write-probe")deny();
   inject("before-begin");
   await query(c,"BEGIN ISOLATION LEVEL READ COMMITTED",[],signal);
   await query(c,"SET LOCAL search_path=pg_catalog",[],signal);
   await query(c,"SET LOCAL lock_timeout='1000ms'",[],signal);
   await query(c,"SET LOCAL idle_in_transaction_session_timeout='5000ms'",[],signal);
   if(lifecycle)lifecycle.step("begun");
  },
  async observe(c,route,signal){
   const pid=c.processID;
   const meta=single(await query(c,`SELECT current_database() AS db, current_user AS login, session_user=current_user AS same_role,
    current_setting('row_security')='on' AS rls, current_setting('search_path')='pg_catalog' AS safe_path,
    current_setting('transaction_read_only')='off' AS writable,
    NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolinherit) AS restricted,
    NOT EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND (pg_has_role(current_user,p.oid,'MEMBER') OR pg_has_role(current_user,p.oid,'USAGE') OR pg_has_role(current_user,p.oid,'SET'))) AS no_parent,
    NOT has_table_privilege(current_user,'dbt_fixture.memberships','UPDATE') AND NOT has_any_column_privilege(current_user,'dbt_fixture.memberships','UPDATE')
      AND NOT has_table_privilege(current_user,'dbt_fixture.identity_marker','UPDATE') AND NOT has_any_column_privilege(current_user,'dbt_fixture.identity_marker','UPDATE') AS immutable_authority,
    NULLIF(current_setting('fmr.organization_id',true),'') AS org_scope,
    NULLIF(current_setting('fmr.membership_id',true),'') AS member_scope
    FROM pg_roles r WHERE r.rolname=current_user`,[],signal));
   const t=route.organizationId==="1"?"a":route.organizationId==="2"?"b":null;
   const expectedLogin=typeof options.replacementConfig==="function"&&t==="a"&&route.credentialGeneration==="13"&&route.secretReference==="fixture-a-13"?"fmr_dbt_a_replacement":"fmr_dbt_"+t;
   if(!t||meta.db!=="fmr_dbt_"+t+"_test"||meta.login!==expectedLogin||!meta.same_role||!meta.rls||!meta.safe_path||!meta.writable||!meta.restricted||!meta.no_parent||!meta.immutable_authority)deny();
   const marker=single(await query(c,"SELECT environment,organization_id,locator_id,endpoint_id,schema_version,organization_status FROM dbt_fixture.identity_marker",[],signal));
   if(marker.environment!==route.environment||marker.organization_id!==route.organizationId||marker.locator_id!==route.locatorId||marker.endpoint_id!==route.endpointId||marker.schema_version!==1||marker.organization_status!=="active")deny();
   const member=single(await query(c,"SELECT * FROM dbt_fixture.lock_membership($1::bigint)",[route.membershipId],signal));
   if(member.organization_id!==marker.organization_id)deny();
   const lock=single(await query(c,"SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND relation='dbt_fixture.memberships'::regclass AND mode='RowShareLock' AND granted) AS held",[],signal));
   if(!lock.held)deny();
   bound.set(c,route.organizationId);
   events.push("observe:"+route.organizationId+":"+pid);
   return {environment:marker.environment,organizationId:marker.organization_id,locatorId:marker.locator_id,endpointId:marker.endpoint_id,
    organizationStatus:marker.organization_status,membershipId:member.membership_id,userId:member.user_id,membershipVersion:member.version,
    role:member.role,membershipStatus:member.status,runtimeRestricted:true,schemaCompatible:marker.schema_version===1,
    scopeOrganizationId:meta.org_scope,scopeMembershipId:meta.member_scope};
  },
  async bindScope(c,route,signal){
   if(bound.get(c)!==route.organizationId)deny();
   await query(c,"SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[route.organizationId,route.membershipId],signal);
  },
  async runProbe(c,op,signal){
   if(reconciliation||op!=="admin-write-probe"||!bound.has(c))deny();
   const org=bound.get(c);
   if(options.beforeWrite)await options.beforeWrite(org,c.processID);
   active(signal);
   if(options.waitForProbeLock===org){
    await query(c,"SET LOCAL lock_timeout='2000ms'",[],signal);
    try{await query(c,"SELECT pg_advisory_xact_lock(83032)",[],signal);}
    catch(e){events.push("probe-lock-error:"+e.code);throw e;}
   }
   const r=await query(c,"UPDATE dbt_fixture.probes SET value='dbt-03b1-committed' WHERE record_id=1 AND organization_id=$1::bigint",[org],signal);
   if(r.rowCount!==1)deny();
   events.push("write:"+org+":"+c.processID);
   if(options.afterWrite)await options.afterWrite(org,c.processID,signal);
   active(signal);
   if(options.statementWait===org){
    await query(c,"SET LOCAL lock_timeout=0",[],signal);
    await query(c,"SET LOCAL statement_timeout='1500ms'",[],signal);
    try{await query(c,"SELECT pg_advisory_xact_lock(83033)",[],signal);}
    catch(e){events.push("probe-statement-error:"+e.code);throw e;}
   }
   if(options.revokeAfterWrite===org)authority.get(org).sessionStatus="revoked";
  },
  ...(options.durableOutcomes?{async runDurable(c,route,action,request,signal){
   if(bound.get(c)!==route.organizationId||!["apply","lookup"].includes(action))deny();
   if(reconciliationSource&&action!=="lookup")deny();
   // Compare actual freshly authorized runner route, not caller-provided authority.
   if(reconciliationTarget)reconciliation.verify(options.reconciliationTicket,route,action,request);
   if(quarantine)quarantine.authorize(quarantineAttempt,options.reconciliationTicket,action);
   const sql=action==="apply"?"SELECT dbt_b09.apply_operation($1::bigint,$2::uuid,$3::bigint,$4::integer,$5::bigint,$6::integer)::text AS result":"SELECT dbt_b09.lookup_operation($1::bigint,$2::uuid,$3::bigint,$4::integer,$5::bigint,$6::integer)::text AS result";
   if(identityTracker){
    const checkout=checkoutIdentity.get(c);
    const observed=await physical(c,signal);
    identityTracker.bind(checkout,route,action,request,observed);tracked.add(c);
    identityEvents.push(Object.freeze({phase:"before",...await identityTracker.verify(checkout,route,action,request,observed)}));
   }
   if(lifecycle)lifecycle.step("bound");
   inject("before-operation");
   if(options.beforeDurable)await options.beforeDurable(route.organizationId,action,c.processID);
   const row=single(await query(c,sql,[route.organizationId,request.operationId,route.membershipId,route.userId,route.membershipVersion,request.delta],signal));
   events.push("durable-"+action+":"+route.organizationId+":"+c.processID);
   if(identityTracker){
    const checkout=checkoutIdentity.get(c);
    identityEvents.push(Object.freeze({phase:"after",...await identityTracker.verify(checkout,route,action,request,await physical(c,signal))}));
   }
   if(reconciliationSource)originalBinding=Object.freeze({route,request,identity:identityEvents.at(-1)});
   if(lifecycle)lifecycle.step("executed");
   inject("after-operation");
   if(options.afterDurable)await options.afterDurable(route.organizationId,action,c.processID);
   if(options.revokeAfterDurable===route.organizationId)authority.get(route.organizationId).sessionStatus="revoked";
   return row.result;
  }}:{}),
  async commit(c,signal){
   active(signal);
   if(lifecycle)lifecycle.step("commit-entered");
   inject("before-commit-send");
   if(options.durableOutcomes&&options.failBeforeCommit===true)throw Error("synthetic failure before COMMIT send");
   if(lifecycle)lifecycleNotes.push("commit-invoked");
   const r=await c.query("COMMIT");
   if(lifecycle&&r.command==="COMMIT"){lifecycle.step("driver-ack");inject("lost-ack");lifecycle.step("acknowledged");}
   if(options.durableOutcomes&&options.loseCommitAcknowledgement===true&&r.command==="COMMIT")throw Error("synthetic lost acknowledgement after actual COMMIT");
   return r.command;
  },
  async rollback(c){
   const result=(await c.query("ROLLBACK")).command;
   if(lifecycle&&result==="ROLLBACK")lifecycleNotes.push("rollback-ack");
   return result;
  },
  async release(c,destroy){
   bound.delete(c);
   const checkout=checkoutIdentity.get(c);
   try{
   if(!destroy){
    try{
     const r=single(await c.query("SELECT NULLIF(current_setting('fmr.organization_id',true),'') IS NULL AND NULLIF(current_setting('fmr.membership_id',true),'') IS NULL AND current_user=session_user AS clean"));
     if(!r.clean)deny();
    }catch{c.release(true);throw Error("DBT cleanup denied");}
   }
   c.release(destroy);
   }finally{
    if(identityTracker){
     checkoutIdentity.delete(c);
     if(tracked.has(c)){
      tracked.delete(c);identityTracker.forget(checkout);
      identityEvents.push(Object.freeze({phase:"forgotten",checkoutId:checkout.checkoutId}));
     }
    }
   }
  }
 };
 const runner=new TenantTransactionRunner("test",poolManager,adapters,10000,8000);
 async function prepare(org,op="admin-write-probe",signal){return runner.prepare("proof-"+org,org,op,signal);}
 async function executePrepared(org,grant,signal){return runner.execute(grant,"proof-"+org,signal);}
 async function execute(org,op="admin-write-probe",signal){return executePrepared(org,await prepare(org,op,signal),signal);}
 // Fixed synthetic logical rotation only; existing disposable credentials unchanged.
 function rotate(org){
  const old=registry.get(org),t=org==="1"?"a":org==="2"?"b":null;
  if(!options.logicalRotation||!t||old?.credentialGeneration!=="1")deny();
  registry.set(org,{...old,credentialGeneration:"2",secretReference:"fixture-"+t+"-2"});
 }
 async function close(){
  poolManager.stop();
  const end=Date.now()+3000;
  while(poolManager.snapshot().pools&&Date.now()<end)await new Promise(r=>setTimeout(r,10));
  if(poolManager.snapshot().pools)deny();
 }
 async function prepareDurable(org,action,request,proof="proof-"+org){return runner.prepareDurable(proof,org,action,request);}
 async function executeDurable(org,grant,proof="proof-"+org){
  if(!lifecycle)return runner.executeDurable(grant,proof);
  lifecycle.step("attempt");
  let unknown=false;
  try{return await runner.executeDurable(grant,proof);}
  catch(e){unknown=e?.code==="TENANT_COMMIT_UNKNOWN";throw e;}
  finally{
   lifecycle.finish();
   if(reconciliationSource&&unknown&&originalBinding){
    unknownTicket=reconciliation.issue(originalBinding.route,originalBinding.request,originalBinding.identity,lifecycle.snapshot());
   }
  }
 }
 async function durable(org,action,request){return executeDurable(org,await prepareDurable(org,action,request));}
 async function reconcile(org,request,proof="proof-"+org){
  if(!reconciliationTarget)deny();
  const grant=await prepareDurable(org,"lookup",request,proof);
  const result=reconciliation.interpret(await executeDurable(org,grant,proof));
  return quarantine?quarantine.attest(quarantineAttempt,options.reconciliationTicket,result):result;
 }
 // Test-only changes to the simulated global authority, never database roles.
 function changeDurableAuthority(org,state){
  if(!options.durableOutcomes||!authority.has(org))deny();
  const current=authority.get(org);
  if(state==="revoked")authority.set(org,{...current,sessionStatus:"revoked"});
  else if(state==="second-actor")authority.set(org,{...current,sessionStatus:"active",membershipId:"8",userId:4,sessionVersion:"32345678-1234-1234-1234-123456789abc"});
  else if(reconciliationTarget&&state==="new-session")authority.set(org,{...current,sessionVersion:"42345678-1234-1234-1234-123456789abc"});
  else if(reconciliationTarget&&state==="new-membership-version")authority.set(org,{...current,membershipVersion:"2"});
  else deny();
 }
 return {execute,prepare,executePrepared,prepareDurable,executeDurable,durable,changeDurableAuthority,rotate,close,events,poolManager,livePools,
  ...(reconciliationSource?{unknownTicket:()=>{if(!unknownTicket)deny();return unknownTicket;}}:{}),
  ...(reconciliationTarget?{reconcile}:{}),
  ...(identityTracker?{identityEvidence:()=>Object.freeze([...identityEvents]),trackedOperations:()=>identityTracker.size()}: {}),
  ...(lifecycle?{lifecycleEvidence:()=>Object.freeze({...lifecycle.snapshot(),notes:Object.freeze([...lifecycleNotes])})}:{})};
}
module.exports={createFixture};

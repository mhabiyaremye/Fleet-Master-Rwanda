"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { issueOpaqueSession, readOpaqueSession, revokeOpaqueSession, isOpaqueCredentialStale } = require("../src/modules/auth/opaque-session.repository.js");
const { digestSessionCredential, generateSessionCredential } = require("../src/modules/auth/session-credential.js");
const {readOpaqueLegacyOwnProfile}=require("../src/middleware/opaque-legacy-profile.js");
const {deriveCsrfToken}=require("../src/modules/auth/session-csrf.js");
const { createOpaqueProtectedRequest }=require("../src/middleware/opaque-protected-request.js");
const { withOpaqueTenantTransaction }=require("../src/middleware/opaque-tenant-transaction.js");
const { TenantAccessDenied }=require("../src/middleware/tenant-transaction.js");
require("../src/config/environment.js");

const database = "fleet_master_assignment_test";
if (process.env.RUN_OPAQUE_SESSION_INTEGRATION !== "1" || process.env.DATABASE_URL ||
    !["127.0.0.1","localhost","::1"].includes(process.env.db_host) ||
    (process.env.DB_HOST ?? process.env.db_host) !== process.env.db_host ||
    process.env.DB_NAME !== database || process.env.db_name !== database ||
    !process.env.TEST_TENANT_RUNTIME_PASSWORD) throw Error("Use isolated opaque-session test runner");
const config = { host:process.env.db_host, port:Number(process.env.db_port||5432), database, connectionTimeoutMillis:5000 };
const owner = new Pool({...config,user:process.env.db_user,password:process.env.db_password});
const runtime = new Pool({...config,user:"fleet_master_runtime",password:process.env.TEST_TENANT_RUNTIME_PASSWORD});
const previousMode=process.env.TENANT_ONLY_MODE;
let user, orgA, orgB, memberA, memberB, hash, verified=false;
const tag=randomUUID();
before(async()=>{
  assert.equal((await owner.query("SELECT current_database() AS name")).rows[0].name,database);
  assert.equal((await runtime.query("SELECT current_database() AS name,session_user AS role")).rows[0].role,"fleet_master_runtime");
  assert.equal((await runtime.query("SELECT current_database() AS name")).rows[0].name,database);
  verified=true;
  process.env.TENANT_ONLY_MODE="true";
  hash="synthetic-verified-hash-"+tag;
  user=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,$2,'Driver','approved') RETURNING id",[tag+"@example.test",hash])).rows[0].id;
  const org=async suffix=>(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Session fixture',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;
  orgA=await org("a");orgB=await org("b");
  const member=async(o,role)=>(await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES ($1,$2,$3,'approved',$4) RETURNING membership_id",[o,user,role,randomUUID()])).rows[0].membership_id;
  memberA=await member(orgA,"Fleet Manager");memberB=await member(orgB,"Driver");
});
after(async()=>{
  try {
    if(verified&&user!==undefined){
      await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[user]);
      await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);
      await owner.query("DELETE FROM public.users WHERE id=$1",[user]);
    }
    if(verified)for(const org of [orgA,orgB])if(org)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);
  }finally{
    if(previousMode===undefined)delete process.env.TENANT_ONLY_MODE;else process.env.TENANT_ONLY_MODE=previousMode;
    await Promise.all([owner.end(),runtime.end()]);
  }
});
const issue=(organizationId=orgA,overrides={})=>issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:user,verifiedPasswordHash:hash,organizationId,...overrides});
const read=(issued,overrides={})=>readOpaqueSession(runtime,{mode:"tenant",credential:issued.credential,...overrides});

test("restricted runtime issues independent credentials and persists only their digests",async()=>{
  const a=await issue(),b=await issue();
  assert.ok(a&&b);
  assert.equal(a.credential===b.credential,false);
  assert.notEqual(a.session.sessionVersion,b.session.sessionVersion);
  assert.equal(a.session.membershipId,memberA);
  assert.equal(a.session.role,"Fleet Manager");
  const {rows:[row]}=await owner.query("SELECT token_digest,credential_kind,extract(epoch FROM expires_at-created_at)::int AS lifetime FROM public.user_sessions WHERE id=$1",[a.session.sid]);
  assert.equal(row.credential_kind,"opaque_v1");
  assert.equal(row.lifetime,28800);
  assert.equal(row.token_digest.equals(digestSessionCredential(a.credential)),true);
  assert.equal(JSON.stringify(a.session).includes(a.credential),false);
  assert.equal(await read(a,{credential:row.token_digest.toString("base64url")}),null);
  assert.equal((await read(a)).sid,a.session.sid);
});
test("wrong or changed credentials and inactive membership cannot issue sessions",async()=>{
  assert.equal(await issue(orgA,{verifiedPasswordHash:"not-current"}),null);
  await owner.query("UPDATE public.users SET password=$2 WHERE id=$1",[user,hash+"-changed"]);
  try{assert.equal(await issue(),null);}finally{await owner.query("UPDATE public.users SET password=$2 WHERE id=$1",[user,hash]);}
  await owner.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[memberA]);
  try{assert.equal(await issue(),null);}finally{await owner.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[memberA]);}
});
test("mode and session version cannot cross context; role and membership are live",async()=>{
  const a=await issue(),b=await issue(orgB);
  assert.ok(a&&b);
  assert.equal((await read(b)).organizationId,orgB);
  assert.equal((await read(b)).membershipId,memberB);
  assert.equal(await read(a,{expectedVersion:b.session.sessionVersion}),null);
  assert.equal(await read(a,{mode:"legacy"}),null);
  await owner.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[memberA]);
  try{assert.equal((await read(a)).role,"Finance Manager");}finally{await owner.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[memberA]);}
  await owner.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[memberA]);
  try{assert.equal(await read(a,{touch:true}),null);assert.ok(await read(b));}finally{await owner.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[memberA]);}
});
test("absolute expiry rejects even recently active sessions; idle expiry cannot be revived",async()=>{
  const absolute=await issue(),idle=await issue();
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '8 hours 1 second',expires_at=t.n-interval '1 second',last_activity_at=t.n-interval '2 seconds' FROM t WHERE id=$1",[absolute.session.sid]);
  assert.equal(await read(absolute,{touch:true}),null);
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '10 minutes 1 second' FROM t WHERE id=$1",[idle.session.sid]);
  assert.equal(await read(idle,{touch:true}),null);
});
test("qualifying activity updates exact idle timestamp without extending absolute expiry",async()=>{
  const a=await issue();
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '9 minutes' FROM t WHERE id=$1",[a.session.sid]);
  const before=await read(a);
  const untouched=await read(a);
  assert.equal(untouched.lastActivityAt,before.lastActivityAt);
  const touched=await read(a,{touch:true});
  assert.ok(Date.parse(touched.lastActivityAt)>Date.parse(before.lastActivityAt));
  assert.equal(touched.expiresAt,before.expiresAt);
  assert.equal((await read(a)).lastActivityAt,touched.lastActivityAt);
});
test("revocation is scoped to credential and version, and replay remains denied",async()=>{
  const a=await issue(),b=await issue();
  assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:b.session.sessionVersion}),false);
  assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion}),true);
  assert.equal(await read(a,{touch:true}),null);
  assert.ok(await read(b));
  assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion}),false);
});
test("legacy opaque mode works separately and never resolves a JWT row",async()=>{
  const a=await issueOpaqueSession(owner,{mode:"legacy",verifiedUserId:user,verifiedPasswordHash:hash});
  assert.equal(a.session.organizationId,null);
  assert.equal(a.session.role,"Driver");
  assert.ok(await readOpaqueSession(owner,{mode:"legacy",credential:a.credential}));
  assert.equal(await read(a),null);
  await owner.query("INSERT INTO public.user_sessions(id,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",[randomUUID(),user]);
  assert.equal(await readOpaqueSession(owner,{mode:"legacy",credential:Buffer.alloc(32).toString("base64url")}),null);
});
test("restricted runtime cannot mutate stored digest, session version or absolute expiry",async()=>{
  const a=await issue();
  for(const column of ["token_digest","session_version","expires_at","credential_kind"]){
    await assert.rejects(runtime.query("UPDATE public.user_sessions SET "+column+"="+column+" WHERE id=$1",[a.session.sid]),e=>e.code==="42501");
  }
  await assert.rejects(runtime.query("DELETE FROM public.user_sessions WHERE id=$1",[a.session.sid]),e=>e.code==="42501");
});

test("atomic rotation invalidates previous credential and selects only approved tenant context",async()=>{
  const a=await issue(), unrelated=await issue();
  const next=await issue(orgB,{previousCredential:a.credential,previousVersion:a.session.sessionVersion});
  assert.ok(next&&!next.conflict);
  assert.equal(next.credential===a.credential,false);
  assert.notEqual(next.session.sessionVersion,a.session.sessionVersion);
  assert.equal(next.session.organizationId,orgB);
  assert.equal(next.session.membershipId,memberB);
  assert.equal(await read(a),null);
  assert.ok(await read(next));assert.ok(await read(unrelated));
  const row=(await owner.query("SELECT revocation_reason FROM public.user_sessions WHERE id=$1",[a.session.sid])).rows[0];
  assert.equal(row.revocation_reason,"session_rotated");
});
test("concurrent rotation of one predecessor commits exactly one successor",async()=>{
  const a=await issue();
  const previous={previousCredential:a.credential,previousVersion:a.session.sessionVersion};
  const results=await Promise.all([issue(orgA,previous),issue(orgB,previous)]);
  assert.equal(results.filter(x=>x?.conflict===true).length,1);
  const success=results.filter(x=>x?.credential);
  assert.equal(success.length,1);
  assert.ok(await read(success[0]));
  assert.equal(await read(a),null);
});
test("stale version and changed password do not revoke a valid predecessor",async()=>{
  const a=await issue();
  assert.equal((await issue(orgA,{previousCredential:a.credential,previousVersion:randomUUID()})).conflict,true);
  assert.equal(await issue(orgA,{previousCredential:a.credential,previousVersion:a.session.sessionVersion,verifiedPasswordHash:"wrong"}),null);
  assert.ok(await read(a));
});
test("failed successor insertion rolls back predecessor revocation",async()=>{
  const a=await issue();
  const failingPool={async connect(){
    const client=await runtime.connect();
    return {query(sql,params){
      if(sql.includes("INSERT INTO public.user_sessions AS s"))throw Error("Synthetic insertion failure");
      return client.query(sql,params);
    },release(destroy){client.release(destroy);}};
  }};
  await assert.rejects(issueOpaqueSession(failingPool,{mode:"tenant",verifiedUserId:user,verifiedPasswordHash:hash,organizationId:orgA,previousCredential:a.credential,previousVersion:a.session.sessionVersion}),e=>e.code==="SESSION_REPOSITORY_FAILED");
  assert.ok(await read(a));
});

test("stale-cookie status distinguishes unknown, expired, revoked and live sessions",async()=>{
  const live=await issue(), idle=await issue(), absolute=await issue(), revoked=await issue();
  const stale=credential=>isOpaqueCredentialStale(runtime,{mode:"tenant",credential});
  assert.equal(await stale(live.credential),false);
  assert.equal(await stale(generateSessionCredential()),true);
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '10 minutes 1 second' FROM t WHERE id=$1",[idle.session.sid]);
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '8 hours 1 second',expires_at=t.n-interval '1 second',last_activity_at=t.n-interval '2 seconds' FROM t WHERE id=$1",[absolute.session.sid]);
  await revokeOpaqueSession(runtime,{mode:"tenant",credential:revoked.credential,expectedVersion:revoked.session.sessionVersion});
  assert.equal(await stale(idle.credential),true);
  assert.equal(await stale(absolute.credential),true);
  assert.equal(await stale(revoked.credential),true);
  assert.equal(await stale(live.credential),false);
  assert.ok(await read(live));
});
test("authority denial and wrong mode do not classify live credentials as stale",async()=>{
  const a=await issue(), legacy=await issueOpaqueSession(owner,{mode:"legacy",verifiedUserId:user,verifiedPasswordHash:hash});
  const stale=credential=>isOpaqueCredentialStale(runtime,{mode:"tenant",credential});
  assert.equal(await stale(legacy.credential),false);
  await owner.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[memberA]);
  try{
    assert.equal(await read(a),null);
    assert.equal(await stale(a.credential),false);
  }finally{await owner.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[memberA]);}
});

const origin="https://fleet.example.test", csrfKey=Buffer.alloc(32,9);
async function grant(issued,{method="POST",pool=runtime,mode="tenant"}={}) {
  const middleware=createOpaqueProtectedRequest({pool,mode,expectedOrigin:origin,csrfKey})(["Fleet Manager","Driver","Finance Manager"]);
  const headers={cookie:"__Host-fmr_session="+issued.credential,"x-fmr-session-version":issued.session.sessionVersion};
  if(method!=="GET"&&method!=="HEAD")Object.assign(headers,{origin,"x-fmr-request":"1","x-fmr-csrf":deriveCsrfToken(issued.credential,csrfKey)});
  const req={method,secure:true,headers,rawHeaders:Object.entries(headers).flat()};
  const res={set(){return this;},status(code){throw Error("Unexpected preflight status "+code);}};
  let next=false;
  await middleware(req,res,()=>{next=true;});
  assert.equal(next,true);
  return req.opaqueAccess;
}
const business=(access,work,touch=true,effect="write")=>withOpaqueTenantTransaction(runtime,access,{allowedRoles:["Fleet Manager","Driver","Finance Manager"],touch,effect},work);
async function vehicle(org,suffix) {
  return (await owner.query("INSERT INTO public.vehicles(plate_number,make,model,year,organization_id) VALUES ($1,'Synthetic','Test',2022,$2) RETURNING vehicle_id",["S"+tag.slice(0,8)+suffix,org])).rows[0].vehicle_id;
}
test("opaque business transaction uses restricted RLS role and commits only scoped writes",async()=>{
  const a=await issue(),b=await issue(orgB);
  const ids=[];
  try{
    const va=await vehicle(orgA,"A");ids.push(va);
    const vb=await vehicle(orgB,"B");ids.push(vb);
    const access=await grant(a);
    const result=await business(access,async(client,context)=>{
      assert.equal(context.organizationId,orgA);
      assert.equal((await client.query("SELECT current_user AS name")).rows[0].name,"fleet_master_operations");
      assert.deepEqual((await client.query("SELECT vehicle_id FROM public.vehicles WHERE vehicle_id=ANY($1::int[]) ORDER BY vehicle_id",[ids])).rows,[{vehicle_id:va}]);
      assert.equal((await client.query("UPDATE public.vehicles SET make='Foreign denied' WHERE vehicle_id=$1",[vb])).rowCount,0);
      assert.equal((await client.query("UPDATE public.vehicles SET make='Committed' WHERE vehicle_id=$1 AND organization_id=$2",[va,context.organizationId])).rowCount,1);
      return "committed";
    });
    assert.equal(result,"committed");
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[va])).rows[0].make,"Committed");
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[vb])).rows[0].make,"Synthetic");
    const other=await grant(b,{method:"GET"});
    await business(other,async(client,ctx)=>{
      assert.equal(ctx.organizationId,orgB);
      assert.deepEqual((await client.query("SELECT vehicle_id FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[ids])).rows,[{vehicle_id:vb}]);
    },false,"read");
    await assert.rejects(business(access,()=>{throw Error("grant reused");}),TenantAccessDenied);
  }finally{if(ids.length)await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[ids]);}
});
test("copied, wrong-pool and legacy contexts cannot acquire opaque transaction authority",async()=>{
  const access=await grant(await issue());
  let called=false;
  const work=()=>{called=true;};
  await assert.rejects(business({...access},work),TenantAccessDenied);
  await assert.rejects(withOpaqueTenantTransaction(owner,access,{allowedRoles:["Fleet Manager"],touch:false},work),TenantAccessDenied);
  await assert.rejects(withOpaqueTenantTransaction(runtime,access,{allowedRoles:["Driver"],touch:false},work),TenantAccessDenied);
  assert.equal(called,false);
  await business(access,async()=>{},false);
});
test("revocation, role change and membership removal after preflight deny before business SQL",async()=>{
  const a=await issue(),revoked=await grant(a);
  await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion});
  let called=false;const work=()=>{called=true;};
  await assert.rejects(business(revoked,work),TenantAccessDenied);
  const b=await issue(),role=await grant(b);
  await owner.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[memberA]);
  try{await assert.rejects(business(role,work),TenantAccessDenied);}finally{await owner.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[memberA]);}
  const member=await grant(b);
  await owner.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[memberA]);
  try{await assert.rejects(business(member,work),TenantAccessDenied);}finally{await owner.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[memberA]);}
  assert.equal(called,false);
});
test("transaction locks prevent competing revocation and membership change until completion",async()=>{
  const a=await issue(),access=await grant(a);
  await business(access,async()=>{
    await assert.rejects(owner.query("SELECT id FROM public.user_sessions WHERE id=$1 FOR UPDATE NOWAIT",[a.session.sid]),e=>e.code==="55P03");
    await assert.rejects(owner.query("SELECT membership_id FROM public.organization_memberships WHERE membership_id=$1 FOR UPDATE NOWAIT",[memberA]),e=>e.code==="55P03");
  });
  assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion}),true);
  assert.equal(await read(a),null);
});
test("qualifying activity commits atomically and failed business work does not extend idle lifetime",async()=>{
  const a=await issue();
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '9 minutes' FROM t WHERE id=$1",[a.session.sid]);
  const before=await read(a);
  await business(await grant(a),async()=>{},false);
  assert.equal((await read(a)).lastActivityAt,before.lastActivityAt);
  const id=await vehicle(orgA,"C");
  try{
    await assert.rejects(business(await grant(a),async(client)=>{
      await client.query("UPDATE public.vehicles SET make='Must roll back' WHERE vehicle_id=$1 AND organization_id=$2",[id,orgA]);
      throw Error("private failure");
    }),e=>e.code==="OPAQUE_TRANSACTION_FAILED"&&!e.message.includes("private"));
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[id])).rows[0].make,"Synthetic");
    assert.equal((await read(a)).lastActivityAt,before.lastActivityAt);
    await business(await grant(a),async()=>{});
    const after=await read(a);
    assert.ok(Date.parse(after.lastActivityAt)>Date.parse(before.lastActivityAt));
    assert.equal(after.expiresAt,before.expiresAt);
  }finally{await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[id]);}
});
test("expiry after preflight denies work; scope tampering rolls back writes",async()=>{
  const a=await issue(),access=await grant(a);
  await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '11 minutes' FROM t WHERE id=$1",[a.session.sid]);
  await assert.rejects(business(access,()=>{throw Error("Unexpected work");}),TenantAccessDenied);
  const b=await issue(),id=await vehicle(orgA,"D");
  try{
    await assert.rejects(business(await grant(b),async(client)=>{
      await client.query("UPDATE public.vehicles SET make='Must roll back' WHERE vehicle_id=$1 AND organization_id=$2",[id,orgA]);
      await client.query("SELECT set_config('fmr.organization_id',$1,true)",[orgB]);
    }),e=>e.code==="OPAQUE_TRANSACTION_FAILED");
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[id])).rows[0].make,"Synthetic");
  }finally{await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[id]);}
});
test("absolute expiry during business work rolls back before commit",async()=>{
  const a=await issue(),id=await vehicle(orgA,"E"),access=await grant(a);
  try{
    await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET expires_at=t.n+interval '5 seconds',created_at=t.n+interval '5 seconds'-interval '8 hours',last_activity_at=t.n FROM t WHERE id=$1",[a.session.sid]);
    let entered=false;
    await assert.rejects(business(access,async(client)=>{
      entered=true;
      await client.query("UPDATE public.vehicles SET make='Must roll back' WHERE vehicle_id=$1 AND organization_id=$2",[id,orgA]);
      await client.query("SELECT pg_sleep(6)");
    }),TenantAccessDenied);
    assert.equal(entered,true);
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[id])).rows[0].make,"Synthetic");
    assert.equal(await read(a),null);
  }finally{await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[id]);}
});

test("safe HTTP grant cannot authorize a business mutation classification",async()=>{
  const access=await grant(await issue(),{method:"GET"});
  let called=false;
  await assert.rejects(business(access,()=>{called=true;},true,"write"),TenantAccessDenied);
  assert.equal(called,false);
  await business(access,async()=>{called=true;},false,"read");
  assert.equal(called,true);
});
test("legacy own-profile transaction uses restricted role, verifies live authority and never exposes global fleet SQL",async()=>{
  assert.ok(process.env.TEST_LEGACY_PROFILE_PASSWORD,"Dedicated synthetic profile role required");
  const legacyPool=new Pool({...config,user:"fleet_master_legacy_profile",password:process.env.TEST_LEGACY_PROFILE_PASSWORD});
  const savedTenant=process.env.TENANT_ONLY_MODE,savedIntegration=process.env.TENANT_INTEGRATION_ENABLED;
  try{
    delete process.env.TENANT_ONLY_MODE;delete process.env.TENANT_INTEGRATION_ENABLED;
    const a=await issueOpaqueSession(owner,{mode:"legacy",verifiedUserId:user,verifiedPasswordHash:hash});
    const ownGrant=()=>grant(a,{method:"GET",pool:legacyPool,mode:"legacy"});
    const readProfile=access=>readOpaqueLegacyOwnProfile(legacyPool,access,{expectedDatabase:database});
    const access=await ownGrant();
    assert.deepEqual(await readProfile(access),{firstname:null,lastname:null,role:"Driver"});
    await assert.rejects(readProfile(access),TenantAccessDenied);
    await assert.rejects(legacyPool.query("SELECT password FROM public.users"),e=>e.code==="42501");
    await assert.rejects(legacyPool.query("SELECT vehicle_id FROM public.vehicles"),e=>e.code==="42501");
    const denied=await ownGrant();
    await owner.query("UPDATE public.users SET role='Finance Manager' WHERE id=$1",[user]);
    try{await assert.rejects(readProfile(denied),TenantAccessDenied);}
    finally{await owner.query("UPDATE public.users SET role='Driver' WHERE id=$1",[user]);}
    const stale=await ownGrant();
    await revokeOpaqueSession(owner,{mode:"legacy",credential:a.credential,expectedVersion:a.session.sessionVersion});
    await assert.rejects(readProfile(stale),TenantAccessDenied);
  }finally{
    if(savedTenant===undefined)delete process.env.TENANT_ONLY_MODE;else process.env.TENANT_ONLY_MODE=savedTenant;
    if(savedIntegration===undefined)delete process.env.TENANT_INTEGRATION_ENABLED;else process.env.TENANT_INTEGRATION_ENABLED=savedIntegration;
    await legacyPool.end();
  }
});

test("GET and HEAD use SELECT-only operational role; tenant boundaries and activity remain enforced",async()=>{
  const a=await issue(),ids=[];
  try{
    const va=await vehicle(orgA,"R");ids.push(va);
    const vb=await vehicle(orgB,"S");ids.push(vb);
    await owner.query("WITH t AS (SELECT statement_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '9 minutes' FROM t WHERE id=$1",[a.session.sid]);
    const before=await read(a);
    for(const method of ["GET","HEAD"]){
      await business(await grant(a,{method}),async(client,ctx)=>{
        assert.equal(ctx.organizationId,orgA);
        assert.equal((await client.query("SELECT current_user AS name")).rows[0].name,"fleet_master_operations_read");
        assert.deepEqual((await client.query("SELECT vehicle_id FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[ids])).rows,[{vehicle_id:va}]);
      },method==="GET","read");
    }
    const after=await read(a);
    assert.ok(Date.parse(after.lastActivityAt)>Date.parse(before.lastActivityAt));
    assert.equal(after.expiresAt,before.expiresAt);
  }finally{if(ids.length)await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[ids]);}
});
test("database rejects mutations and secret reads even inside a read-classified callback",async()=>{
  const a=await issue(),id=await vehicle(orgA,"T");
  try{
    const before=await read(a);
    const attempts=[
      ["UPDATE public.vehicles SET make='Denied' WHERE vehicle_id=$1",[id]],
      ["DELETE FROM public.vehicles WHERE vehicle_id=$1",[id]],
      ["INSERT INTO public.vehicles(plate_number,make,model,year,organization_id) VALUES ('DENIED','Test','Test',2022,$1)",[orgA]],
      ["SELECT vehicle_id FROM public.vehicles WHERE vehicle_id=$1 FOR UPDATE",[id]],
      ["SELECT password FROM public.users WHERE id=$1",[user]],
      ["SELECT token_digest FROM public.user_sessions WHERE id=$1",[a.session.sid]],
      ["SELECT * FROM public.fleet_document_files LIMIT 1",[]],
      ["SELECT nextval('public.vehicles_vehicle_id_seq')",[]]
    ];
    for(const [sql,args] of attempts){
      let denied=false;
      await assert.rejects(business(await grant(a,{method:"GET"}),async(client)=>{
        try{await client.query(sql,args);}catch(e){denied=e.code==="42501";throw e;}
      },true,"read"),e=>e.code==="OPAQUE_TRANSACTION_FAILED");
      assert.equal(denied,true,sql);
    }
    assert.equal((await owner.query("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[id])).rows[0].make,"Synthetic");
    assert.equal((await read(a)).lastActivityAt,before.lastActivityAt);
  }finally{await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[id]);}
});
test("read role permission drift fails closed before callback",async()=>{
  const a=await issue();
  await owner.query("GRANT UPDATE (make) ON public.vehicles TO fleet_master_operations_read");
  try{
    let called=false;
    await assert.rejects(business(await grant(a,{method:"GET"}),()=>{called=true;},false,"read"),e=>e.code==="OPAQUE_TRANSACTION_FAILED");
    assert.equal(called,false);
  }finally{await owner.query("REVOKE UPDATE (make) ON public.vehicles FROM fleet_master_operations_read");}
  await business(await grant(a,{method:"GET"}),async()=>{},false,"read");
});

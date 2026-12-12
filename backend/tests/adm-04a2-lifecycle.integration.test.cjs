"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {Pool}=require("pg");
const {resolveOrganizationContext}=require("../src/middleware/organization-context.js");
const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
const db="fleet_master_assignment_test",env=process.env;
if(env.CI!=="true"||env.RUN_ADM04A2_INTEGRATION!=="1"||env.DATABASE_URL||env.db_host!=="127.0.0.1"||
 (env.DB_HOST??env.db_host)!=="127.0.0.1"||env.DB_NAME!==db||env.db_name!==db||
 env.db_user!=="fleet_master_ci"||env.db_password!=="ci_only_app_password"||!/^\d+$/.test(env.db_port??""))throw Error("ADM-04A2 disposable CI only");
const config={host:"127.0.0.1",port:Number(env.db_port),database:db,connectionTimeoutMillis:5000,ssl:false};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const executor=new Pool({...config,user:"fleet_master_membership_executor",password:"ci_only_membership_executor",max:1});
const rival=new Pool({...config,user:"fleet_master_membership_executor",password:"ci_only_membership_executor",max:1});
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password",max:1});
const tag=randomUUID().replaceAll("-","").slice(0,16),orgs=[],users=[];
const rows=async(q,p=[]) => (await owner.query(q,p)).rows;
const transition="SELECT fmr_membership.transition_lifecycle($1,$2,$3,$4,$5,$6,$7) AS result";
const read="SELECT fmr_membership.read_lifecycle($1,$2,$3,$4,$5) AS result";
let A,B,admin,other,peer,target,shared,rollback,race,expiry,custody,legacy,pending,nonadmin,loginRace,verified=false;
async function org(suffix){
 const [{organization_id:id}]=await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('Lifecycle fixture',$1,'active') RETURNING organization_id",[tag+"-"+suffix]);orgs.push(id);return id;
}
async function member(org,suffix,{role="Driver",status="approved",account="approved",user,exactId}={}){
 if(user===undefined){const [u]=await rows("INSERT INTO public.users(email,password,employee_id,role,status) VALUES($1,$2,$3,'Driver',$4) RETURNING id",[tag+"-"+suffix+"@example.invalid","synthetic-"+tag,tag+"-"+suffix,account]);user=u.id;users.push(user);}
 const args=[org,user,suffix,role,status];
 const q=exactId===undefined?"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES($1,$2,$3,$4,$5) RETURNING membership_id":"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status,membership_id) OVERRIDING SYSTEM VALUE VALUES($1,$2,$3,$4,$5,$6) RETURNING membership_id";
 const [{membership_id:id}]=await rows(q,exactId===undefined?args:[...args,exactId]);return {org,user,id};
}
async function session(m,{expiry="1 hour",revoked=false}={}){
 const sid=randomUUID();
 await owner.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at,last_activity_at,revoked_at) VALUES($1,$2,$3,$4,clock_timestamp()+$5::interval,clock_timestamp(),CASE WHEN $6 THEN clock_timestamp() ELSE NULL END)",[sid,m.user,m.org,m.id,expiry,revoked]);return sid;
}
const args=(m,actor=admin,action="deactivate",version="0",op=randomUUID())=>[actor.sid,actor.user,actor.org,m.id,action,version,op];
const run=async(m,actor=admin,action="deactivate",version="0",op=randomUUID(),pool=executor)=>(await pool.query(transition,args(m,actor,action,version,op))).rows[0].result;
const inspect=async(m,actor=admin,op=null)=>(await executor.query(read,[actor.sid,actor.user,actor.org,m.id,op])).rows[0].result;
const state=async m=>(await rows("SELECT status,role,employee_id,updated_at FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2",[m.org,m.id]))[0];
const sessions=async m=>rows("SELECT id,revoked_at,last_activity_at,expires_at FROM public.user_sessions WHERE organization_id=$1 AND membership_id=$2 ORDER BY id",[m.org,m.id]);
const events=async m=>rows("SELECT * FROM fmr_membership.lifecycle_events WHERE organization_id=$1 AND target_membership_id=$2 ORDER BY version",[m.org,m.id]);
const deny=(result,code)=>assert.deepEqual(result,{ok:false,code});
const authority=(m,sid=m.sid)=>resolveOrganizationContext(owner,{userId:m.user,sid},m.org);
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db,login:"fleet_master_ci"});
 assert.equal((await rows("SELECT count(*)::int AS n FROM public.schema_migrations WHERE filename='0023_membership_lifecycle.sql'"))[0].n,1);
 assert.deepEqual((await executor.query("SELECT current_database() AS db,session_user AS login")).rows[0],{db,login:"fleet_master_membership_executor"});verified=true;
 A=await org("a");B=await org("b");
 admin=await member(A,"admin",{role:"admin"});other=await member(A,"other",{role:"admin"});peer=await member(B,"peer",{role:"admin"});
 nonadmin=await member(A,"nonadmin");target=await member(A,"target",{exactId:"9007199254741993"});
 shared=await member(B,"target",{user:target.user});rollback=await member(A,"rollback");race=await member(A,"race");
 expiry=await member(A,"expiry");custody=await member(A,"custody");legacy=await member(A,"legacy",{status:"deactivated"});
 pending=await member(A,"pending",{role:null,status:"pending"});loginRace=await member(A,"login-race");
 for(const m of [admin,other,peer,nonadmin,target,shared,rollback,race,expiry,custody,legacy])m.sid=await session(m);
});
after(async()=>{try{
 await Promise.all([executor.end(),rival.end(),runtime.end()]);
 if(verified&&orgs.length){
  // Only disposable synthetic fixture cleanup; no application deletion capability.
  for(const table of ["fmr_membership.lifecycle_events","public.trips","public.vehicle_assignment_history","public.vehicles","public.user_sessions","public.organization_memberships","public.organizations"])await owner.query("DELETE FROM "+table+" WHERE organization_id=ANY($1::bigint[])",[orgs]);
  if(users.length)await owner.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
 }
}finally{await owner.end();}});
test("ADM04A2 restricted functions and append-only privileges preserve runtime boundary",async()=>{
 const funcs=await rows("SELECT proname,prosecdef,pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid IN ('fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid)'::regprocedure,'fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid)'::regprocedure) ORDER BY proname");
 assert.deepEqual(funcs,["read_lifecycle","transition_lifecycle"].map(proname=>({proname,prosecdef:true,owner:"fleet_master_lifecycle_owner"})));
 const [role]=await rows("SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolinherit,rolreplication, EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname<>p.rolname AND pg_has_role(p.oid,r.oid,'MEMBER')) AS inherited FROM pg_roles p WHERE rolname='fleet_master_lifecycle_owner'");
 assert.ok(Object.values(role).every(x=>x===false),JSON.stringify(role));
 const acl=await rows("SELECT role,has_function_privilege(role,'fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid)','EXECUTE') AS mutate,has_function_privilege(role,'fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid)','EXECUTE') AS read,has_table_privilege(role,'fmr_membership.lifecycle_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS audit FROM unnest(ARRAY['fleet_master_runtime','fleet_master_operations','fleet_master_operations_read','fleet_master_membership_executor']) AS roles(role)");
 for(const a of acl)assert.deepEqual(a,{role:a.role,mutate:a.role==="fleet_master_membership_executor",read:a.role==="fleet_master_membership_executor",audit:false});
 const [append]=await rows("SELECT has_table_privilege('fleet_master_lifecycle_owner','fmr_membership.lifecycle_events','SELECT') AS read,has_table_privilege('fleet_master_lifecycle_owner','fmr_membership.lifecycle_events','INSERT') AS insert,has_table_privilege('fleet_master_lifecycle_owner','fmr_membership.lifecycle_events','UPDATE,DELETE,TRUNCATE,TRIGGER') AS modify,has_column_privilege('fleet_master_lifecycle_owner','public.organization_memberships','role','UPDATE') AS role_write,has_column_privilege('fleet_master_lifecycle_owner','public.users','password','SELECT') AS password_read");
 assert.deepEqual(append,{read:true,insert:true,modify:false,role_write:false,password_read:false});
 for(const q of ["SELECT * FROM fmr_membership.lifecycle_events","UPDATE fmr_membership.lifecycle_events SET action='reactivate'","DELETE FROM fmr_membership.lifecycle_events","INSERT INTO fmr_membership.lifecycle_events DEFAULT VALUES","UPDATE public.user_sessions SET revoked_at=clock_timestamp()","UPDATE public.organization_memberships SET status='deactivated'","SET ROLE fleet_master_lifecycle_owner"])await assert.rejects(executor.query(q),e=>e.code==="42501");
 await assert.rejects(runtime.query(transition,args(target)),e=>e.code==="42501");
 await assert.rejects(runtime.query(read,[admin.sid,admin.user,A,target.id,null]),e=>e.code==="42501");
});
test("ADM04A2 repeats lifecycle with exact versions, immutable events and no revived credentials",async()=>{
 const second=await session(target),already=await session(target,{revoked:true}),before=await sessions(target),peerBefore=await sessions(shared),peerState=await state(shared);
 const globals=await rows("SELECT id,status,role FROM public.users WHERE id=ANY($1::int[]) ORDER BY id",[users]);
 assert.ok(await authority(target));assert.ok(await authority(shared));
 assert.deepEqual(await inspect(target),{ok:true,organizationId:A,targetMembershipId:target.id,version:"0",status:"approved"});
 const op=randomUUID(),first=await run(target,admin,"deactivate","0",op);
 assert.equal(first.ok,true);assert.equal(first.version,"1");assert.equal(first.targetMembershipId,"9007199254741993");assert.equal(first.revokedSessions,"2");
 assert.deepEqual(await inspect(target,admin,op),first);deny(await inspect(target,other,op),"MEMBERSHIP_NOT_FOUND");
 assert.equal((await state(target)).status,"deactivated");assert.equal(await authority(target),null);assert.equal(await authority(target,second),null);
 const suspended=await sessions(target);assert.ok(suspended.every(s=>s.revoked_at));assert.deepEqual(suspended.find(s=>s.id===already),before.find(s=>s.id===already));
 assert.equal(await createOrganizationSession(owner,{verifiedUserId:target.user,organizationId:A}),null);
 deny(await run(target,admin,"deactivate","0",op),"MEMBERSHIP_STATE_CONFLICT");
 const next=await run(target,admin,"reactivate","1");assert.equal(next.ok,true);assert.equal(next.version,"2");assert.equal(next.revokedSessions,"0");
 assert.deepEqual(await sessions(target),suspended);assert.equal(await authority(target),null);assert.equal(await authority(target,second),null);
 const fresh=await createOrganizationSession(owner,{verifiedUserId:target.user,organizationId:A});assert.ok(fresh);assert.ok(await authority(target,fresh.sid));
 deny(await run(target,admin,"deactivate","0"),"MEMBERSHIP_STATE_CONFLICT");
 assert.equal((await run(target,admin,"deactivate","2")).version,"3");assert.equal((await run(target,admin,"reactivate","3")).version,"4");assert.equal(await authority(target,fresh.sid),null);
 assert.deepEqual((await events(target)).map(e=>[e.version,e.action,e.role]),[["1","deactivate","Driver"],["2","reactivate","Driver"],["3","deactivate","Driver"],["4","reactivate","Driver"]]);
 assert.deepEqual(await inspect(target,admin,op),first);
 assert.deepEqual(await sessions(shared),peerBefore);assert.deepEqual(await state(shared),peerState);assert.ok(await authority(shared));
 assert.deepEqual(await rows("SELECT id,status,role FROM public.users WHERE id=ANY($1::int[]) ORDER BY id",[users]),globals);
});
test("ADM04A2 rejects foreign targets, protected identities, stale actor and unsafe reactivation",async()=>{
 for(const m of [admin,other])deny(await run(m),"MEMBERSHIP_ACCESS_DENIED");
 deny(await run(target,nonadmin),"MEMBERSHIP_ACCESS_DENIED");deny(await run(target,peer),"MEMBERSHIP_NOT_FOUND");
 deny(await run(shared),"MEMBERSHIP_NOT_FOUND");deny(await run({id:"9223372036854775807"}),"MEMBERSHIP_NOT_FOUND");
 deny(await run(pending),"MEMBERSHIP_STATE_CONFLICT");deny(await run(legacy,admin,"reactivate","0"),"MEMBERSHIP_STATE_CONFLICT");
 const revoked={...admin,sid:await session(admin,{revoked:true})};deny(await run(rollback,revoked),"MEMBERSHIP_ACCESS_DENIED");
 const expired={...admin,sid:await session(admin,{expiry:"-1 second"})};deny(await run(rollback,expired),"MEMBERSHIP_ACCESS_DENIED");
 for(const [action,version] of [["delete","0"],["deactivate","-1"],[null,"0"]])deny(await run(rollback,admin,action,version),"INVALID_MEMBERSHIP_LIFECYCLE");
 assert.equal((await state(legacy)).status,"deactivated");assert.deepEqual(await events(legacy),[]);assert.deepEqual(await events(rollback),[]);
});
test("ADM04A2 atomic audit fault rolls back membership and all credential invalidation",async()=>{
 const m=await state(rollback),s=await sessions(rollback);
 assert.match(rollback.id,/^[1-9]\d*$/);
 await owner.query("ALTER TABLE fmr_membership.lifecycle_events ADD CONSTRAINT adm04a2_fault CHECK(target_membership_id<>"+rollback.id+")");
 try{await assert.rejects(run(rollback),e=>e.code==="23514"&&e.constraint==="adm04a2_fault");assert.deepEqual(await state(rollback),m);assert.deepEqual(await sessions(rollback),s);assert.deepEqual(await events(rollback),[]);}
 finally{await owner.query("ALTER TABLE fmr_membership.lifecycle_events DROP CONSTRAINT adm04a2_fault");}
 assert.equal((await run(rollback)).ok,true);
});
async function awaitBlocked(pids){
 for(let i=0;i<80;i++){const [r]=await rows("SELECT bool_and(cardinality(pg_blocking_pids(pid))>0) AS blocked FROM unnest($1::integer[]) AS p(pid)",[pids]);if(r.blocked)return;await new Promise(r=>setTimeout(r,25));}
 throw Error("Expected physical lock contention not observed");
}
test("ADM04A2 competing physical sessions commit exactly one lifecycle version",{timeout:15000},async()=>{
 const blocker=await owner.connect();let pending=[];
 try{
  await blocker.query("BEGIN");await blocker.query("SELECT 1 FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2 FOR UPDATE",[A,race.id]);
  const pa=(await executor.query("SELECT pg_backend_pid() AS pid")).rows[0].pid,pb=(await rival.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;assert.notEqual(pa,pb);
  pending=[run(race,admin,"deactivate","0",randomUUID(),executor),run(race,other,"deactivate","0",randomUUID(),rival)];const settled=Promise.allSettled(pending);
  await awaitBlocked([pa,pb]);await blocker.query("COMMIT");
  const result=await settled;assert.ok(result.every(x=>x.status==="fulfilled"),JSON.stringify(result));
  const values=result.map(x=>x.value);assert.equal(values.filter(x=>x.ok).length,1);assert.equal(values.filter(x=>!x.ok&&x.code==="MEMBERSHIP_STATE_CONFLICT").length,1);
  assert.equal((await events(race)).length,1);assert.ok((await sessions(race)).every(s=>s.revoked_at));
 }finally{try{await blocker.query("ROLLBACK");}finally{blocker.release();await Promise.allSettled(pending);}}
});
test("ADM04A2 expiry during observed target lock wait rolls back all effects",{timeout:15000},async()=>{
 const blocker=await owner.connect();let pending;const m=await state(expiry),s=await sessions(expiry);
 const actor={...admin,sid:await session(admin,{expiry:"2 seconds"})};
 try{
  await blocker.query("BEGIN");await blocker.query("SELECT 1 FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2 FOR UPDATE",[A,expiry.id]);
  const pid=(await executor.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  pending=run(expiry,actor);const settled=Promise.allSettled([pending]);
  await awaitBlocked([pid]);await new Promise(r=>setTimeout(r,2200));await blocker.query("COMMIT");
  const [v]=await settled;assert.equal(v.status,"rejected");assert.equal(v.reason.code,"FM001");
  assert.deepEqual(await state(expiry),m);assert.deepEqual(await sessions(expiry),s);assert.deepEqual(await events(expiry),[]);
 }finally{try{await blocker.query("ROLLBACK");}finally{blocker.release();if(pending)await Promise.allSettled([pending]);}}
});
test("ADM04A2 concurrent login is revoked or denied across the membership lock",{timeout:15000},async()=>{
 const issuer=await owner.connect();let pending;
 try{
  await issuer.query("BEGIN");
  const issued=await createOrganizationSession(issuer,{verifiedUserId:loginRace.user,organizationId:A});assert.ok(issued);
  const pid=(await executor.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  pending=run(loginRace);const settled=Promise.allSettled([pending]);
  await awaitBlocked([pid]);await issuer.query("COMMIT");
  const [r]=await settled;assert.equal(r.status,"fulfilled");assert.equal(r.value.ok,true);assert.equal(r.value.revokedSessions,"1");assert.equal(await authority(loginRace,issued.sid),null);
  assert.equal((await run(loginRace,admin,"reactivate","1")).ok,true);
  const mutator=await executor.connect();
  try{
   await mutator.query("BEGIN");
   const result=(await mutator.query(transition,args(loginRace,admin,"deactivate","2"))).rows[0].result;assert.equal(result.ok,true);
   const issuerPid=(await issuer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
   pending=createOrganizationSession(issuer,{verifiedUserId:loginRace.user,organizationId:A});const next=Promise.allSettled([pending]);
   await awaitBlocked([issuerPid]);await mutator.query("COMMIT");
   const [v]=await next;assert.equal(v.status,"fulfilled");assert.equal(v.value,null);
  }finally{try{await mutator.query("ROLLBACK");}finally{mutator.release();if(pending)await Promise.allSettled([pending]);}}
 }finally{try{await issuer.query("ROLLBACK");}finally{issuer.release();if(pending)await Promise.allSettled([pending]);}}
});
test("ADM04A2 preserves custody and historical records; blocks nonterminal trips",async()=>{
 const [u]=await rows("SELECT employee_id FROM public.users WHERE id=$1",[custody.user]);
 const [{vehicle_id:v}]=await rows("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year,status,assigned_driver_id,assigned_membership_id) VALUES($1,$2,'Test','Test',2022,'in use',$3,$4) RETURNING vehicle_id",[A,"L"+tag,u.employee_id,custody.id]);
 const [{assignment_id:h}]=await rows("INSERT INTO public.vehicle_assignment_history(organization_id,vehicle_id,driver_employee_id,driver_membership_id) VALUES($1,$2,$3,$4) RETURNING assignment_id",[A,v,u.employee_id,custody.id]);
 const [{trip_id:trip}]=await rows("INSERT INTO public.trips(organization_id,vehicle_id,driver_membership_id,assignment_id,planned_by_membership_id,purpose,origin,destination,departure_date,return_date,estimated_budget) VALUES($1,$2,$3,$4,$5,'Synthetic','A','B',CURRENT_DATE,CURRENT_DATE,0) RETURNING trip_id",[A,v,custody.id,h,admin.id]);
 const history=()=>rows("SELECT * FROM public.vehicle_assignment_history WHERE assignment_id=$1",[h]);
 const journey=()=>rows("SELECT * FROM public.trips WHERE trip_id=$1",[trip]);
 const initial=await history(),j=await journey();
 // Even a caller-supplied foreign GUC cannot hide target custody; restore it.
 const scoped=await executor.connect();
 try{
  await scoped.query("BEGIN");
  await scoped.query("SELECT set_config('fmr.organization_id',$1,true)",[B]);
  deny((await scoped.query(transition,args(custody))).rows[0].result,"MEMBERSHIP_CUSTODY_CONFLICT");
  assert.equal((await scoped.query("SELECT current_setting('fmr.organization_id',true) AS scope")).rows[0].scope,B);
  await scoped.query("ROLLBACK");
  await scoped.query("BEGIN");
  const beforeScope=(await scoped.query("SELECT NULLIF(current_setting('fmr.organization_id',true),'') AS scope")).rows[0].scope;
  assert.equal(beforeScope,null);
  deny((await scoped.query(transition,args(custody))).rows[0].result,"MEMBERSHIP_CUSTODY_CONFLICT");
  assert.equal((await scoped.query("SELECT NULLIF(current_setting('fmr.organization_id',true),'') AS scope")).rows[0].scope,beforeScope);
 }finally{try{await scoped.query("ROLLBACK");}finally{scoped.release();}}
 assert.deepEqual(await history(),initial);assert.deepEqual(await journey(),j);
 // Synthetic owner fixture resolves custody, not the lifecycle function.
 await owner.query("UPDATE public.vehicle_assignment_history SET unassigned_at=clock_timestamp() WHERE assignment_id=$1",[h]);
 await owner.query("UPDATE public.vehicles SET assigned_driver_id=NULL,assigned_membership_id=NULL,status='available' WHERE vehicle_id=$1",[v]);
 deny(await run(custody),"MEMBERSHIP_CUSTODY_CONFLICT");
 await owner.query("UPDATE public.trips SET status='cancelled' WHERE trip_id=$1",[trip]);
 const closed=await history(),cancelled=await journey();
 assert.equal((await run(custody)).ok,true);assert.deepEqual(await history(),closed);assert.deepEqual(await journey(),cancelled);
 console.log("ADM04A2_LIFECYCLE_DATABASE_VERIFIED");
});

test("ADM04B committed write with synthetic lost COMMIT acknowledgment reconciles without replay",async()=>{
 const {membershipLifecycle}=require("../src/modules/accounts/tenant-membership-lifecycle.mts");
 const jwt=require("jsonwebtoken");
 const secret=randomUUID()+randomUUID();
 const token=jwt.sign({userId:admin.user,sid:admin.sid,organizationId:A},secret,{algorithm:"HS256",audience:"fleet-master-tenant",issuer:"fleet-master",expiresIn:300});
 const m=await member(A,"commit-ack");m.sid=await session(m);
 const body={action:"deactivate",expectedVersion:"0",operationId:randomUUID()};
 let commits=0,destroyed=false;
 const wrapped={connect:async()=>{
  const c=await executor.connect();
  return {query:async(sql,values)=>{
   const result=await c.query(sql,values);
   if(sql==="COMMIT"){commits++;throw Error("Synthetic loss after real committed transaction");}
   return result;
  },release:destroy=>{destroyed=destroy===true;c.release(destroy);}};
 }};
 await assert.rejects(membershipLifecycle(wrapped,secret,token,m.id,{kind:"transition",body}),/outcome unconfirmed/);
 assert.equal(commits,1);assert.equal(destroyed,true);
 const event=await membershipLifecycle(executor,secret,token,m.id,{kind:"operation",operationId:body.operationId});
 assert.equal(event.ok,true);assert.equal(event.operationId,body.operationId);assert.equal(event.version,"1");assert.equal(event.revokedSessions,"1");
 assert.equal((await state(m)).status,"deactivated");assert.equal(await authority(m),null);
 assert.equal((await events(m)).length,1);
 deny(await membershipLifecycle(executor,secret,token,m.id,{kind:"operation",operationId:randomUUID()}),"MEMBERSHIP_NOT_FOUND");
 assert.equal((await events(m)).length,1);
 console.log("ADM04B_COMMIT_ACK_RECONCILIATION_VERIFIED");
});

test("ADM04B version validation rejects malformed and exhausted counters before executor checkout",async()=>{
 const {lifecycleInputSchema,membershipLifecycle}=require("../src/modules/accounts/tenant-membership-lifecycle.mts");
 const jwt=require("jsonwebtoken"),secret=randomUUID()+randomUUID();
 const token=jwt.sign({userId:admin.user,sid:admin.sid,organizationId:A},secret,{algorithm:"HS256",audience:"fleet-master-tenant",issuer:"fleet-master",expiresIn:300});
 const m=await member(A,"invalid-version");m.sid=await session(m);
 const body={action:"deactivate",expectedVersion:"0",operationId:randomUUID()};
 const beforeState=await state(m),beforeSessions=await sessions(m),beforeEvents=await events(m);
 let checkouts=0;
 const noCheckout={connect:async()=>{checkouts++;throw Error("Invalid version reached executor");}};
 const invalid=["abc","NaN","", " ","-1","-0","+1","01","00","1.0","1e3","0x10","0b1"," 1","1 ","1\n","\t1","١","9223372036854775807","9223372036854775808","9".repeat(1000),0,1,-1,null,undefined,{},["0"],true];
 for(const action of ["deactivate","reactivate"]){
  for(const expectedVersion of invalid){
   const request={...body,action,expectedVersion};
   assert.equal(lifecycleInputSchema.safeParse(request).success,false,"invalid version "+JSON.stringify(expectedVersion));
   deny(await membershipLifecycle(noCheckout,secret,token,m.id,{kind:"transition",body:request}),"INVALID_MEMBERSHIP_LIFECYCLE");
  }
 }
 for(const expectedVersion of ["0","1","9007199254740993","9223372036854775806"]){
  const parsed=lifecycleInputSchema.safeParse({...body,expectedVersion});
  assert.equal(parsed.success,true);assert.equal(parsed.data.expectedVersion,expectedVersion);
 }
 assert.equal(checkouts,0);
 assert.deepEqual(await state(m),beforeState);assert.deepEqual(await sessions(m),beforeSessions);assert.deepEqual(await events(m),beforeEvents);
 console.log("ADM04B_VERSION_VALIDATION_EXECUTOR_DENIAL_VERIFIED");
});

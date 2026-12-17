"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,randomBytes}=require("node:crypto");
const {Pool}=require("pg");
const jwt=require("jsonwebtoken");
const {audience,issuer}=require("../src/middleware/tenant-authentication.js");
const {decideTenantMembership}=require("../src/modules/accounts/tenant-membership-mutation.mts");
const db="fleet_master_assignment_test";
if(process.env.CI!=="true"||process.env.RUN_PRODUCT03C_INTEGRATION!=="1"||process.env.DATABASE_URL||
 process.env.db_host!=="127.0.0.1"||(process.env.DB_HOST??process.env.db_host)!=="127.0.0.1"||
 process.env.DB_NAME!==db||process.env.db_name!==db||process.env.db_user!=="fleet_master_ci"||
 process.env.db_password!=="ci_only_app_password"||!/^\d+$/.test(process.env.db_port??""))throw Error("PRODUCT-03C disposable CI only");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:db,connectionTimeoutMillis:5000};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const executor=new Pool({...config,user:"fleet_master_membership_executor",password:"ci_only_membership_executor",max:1});
const rival=new Pool({...config,user:"fleet_master_membership_executor",password:"ci_only_membership_executor",max:1});
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password",max:1});
const secret=randomBytes(48).toString("hex"),tag=randomUUID(),orgs=[],users=[];
const rows=async(q,p=[])=> (await owner.query(q,p)).rows;
let A,B,C,admin,other,peer,driver,suspended,globalBad,approveTarget,rejectTarget,raceTarget,rollbackTarget,expiryTarget,badTarget,nullTarget,adminTarget,peerTarget,peerShared,unicodeTarget,tooLongTarget,unchangedTarget,verified=false;
const token=(m,sid=m.sid,org=m.org,user=m.user,key=secret,exp=Math.floor(Date.now()/1000)+3600)=>jwt.sign({sid,userId:user,organizationId:org,exp},key,{algorithm:"HS256",audience,issuer});
const approve={action:"approve",role:"Driver"},reject={action:"reject"};
const run=(target,body=approve,t=token(admin),p=executor)=>decideTenantMembership(p,secret,t,typeof target==="object"?target.id:target,body);
const denied=(v,code)=>assert.deepEqual(v,{ok:false,code});
const get=async(m)=>(await rows("SELECT status,role,employee_id,updated_at FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2",[m.org,m.id]))[0];
const audit=async(m)=>rows("SELECT organization_id::text,target_membership_id::text,actor_membership_id::text,action,previous_status,next_status,previous_role,next_role,decided_at FROM fmr_membership.decisions WHERE organization_id=$1 AND target_membership_id=$2",[m.org,m.id]);
async function org(suffix,status="active"){
 const [{organization_id:id}]=await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('PRODUCT03C fixture',$1,$2) RETURNING organization_id",[tag+"-"+suffix,status]);orgs.push(id);return id;
}
async function member(org,suffix,{role=null,status="pending",account="approved",employee=suffix,user,exactId}={}){
 if(user===undefined){const [u]=await rows("INSERT INTO public.users(email,password,employee_id,role,status) VALUES($1,$2,$3,'Driver',$4) RETURNING id",[tag+"-"+suffix+"@example.invalid","synthetic-"+tag,tag+"-"+suffix,account]);user=u.id;users.push(user);}
 const args=[org,user,employee,role,status];
 const q=exactId===undefined?"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES($1,$2,$3,$4,$5) RETURNING membership_id":"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status,membership_id) OVERRIDING SYSTEM VALUE VALUES($1,$2,$3,$4,$5,$6) RETURNING membership_id";
 const [{membership_id:id}]=await rows(q,exactId===undefined?args:[...args,exactId]);return {org,user,id};
}
async function session(m,{expiry="1 hour",activity="0 seconds",revoked=false}={}){
 const sid=randomUUID();
 await owner.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at,last_activity_at,revoked_at) VALUES($1,$2,$3,$4,clock_timestamp()+$5::interval,clock_timestamp()+$6::interval,CASE WHEN $7 THEN clock_timestamp() ELSE NULL END)",[sid,m.user,m.org,m.id,expiry,activity,revoked]);return sid;
}
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db,login:"fleet_master_ci"});
 assert.equal((await rows("SELECT count(*)::int AS n FROM public.schema_migrations WHERE filename='0022_membership_decision_audit.sql'"))[0].n,1);
 assert.deepEqual((await executor.query("SELECT current_database() AS db,session_user AS login")).rows[0],{db,login:"fleet_master_membership_executor"});verified=true;
 A=await org("a");B=await org("b");C=await org("c","suspended");
 admin=await member(A,"admin",{role:"admin",status:"approved"});other=await member(A,"other",{role:"admin",status:"approved"});
 peer=await member(B,"peer",{role:"admin",status:"approved"});driver=await member(A,"driver",{role:"Driver",status:"approved"});
 suspended=await member(C,"suspended",{role:"admin",status:"approved"});globalBad=await member(A,"globalbad",{role:"admin",status:"approved",account:"deactivated"});
 for(const m of [admin,other,peer,driver,suspended,globalBad])m.sid=await session(m);
 approveTarget=await member(A,"approve",{exactId:"9007199254740993"});
 peerShared=await member(B,"shared",{user:approveTarget.user,role:"Fleet Manager",status:"approved"});
 rejectTarget=await member(A,"reject",{role:"Finance Manager",account:"deactivated"});
 raceTarget=await member(A,"race");rollbackTarget=await member(A,"rollback");expiryTarget=await member(A,"expiry");
 badTarget=await member(A,"bad",{account:"deactivated"});nullTarget=await member(A,"null",{employee:null});
 adminTarget=await member(A,"admin-target",{role:"admin"});peerTarget=await member(B,"peer-target");
 unicodeTarget=await member(A,"unicode",{employee:"é-🚙"});
 tooLongTarget=await member(A,"too-long",{employee:"🚙".repeat(65)});
 unchangedTarget=await member(A,"unchanged");
});
after(async()=>{try{
 await Promise.all([executor.end(),rival.end(),runtime.end()]);
 if(verified&&orgs.length){
  await owner.query("DELETE FROM fmr_onboarding.invitation_delivery WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM fmr_onboarding.email_challenges WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM fmr_onboarding.identity_verifications WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM fmr_onboarding.invitations WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM public.user_sessions WHERE organization_id=ANY($1::bigint[])",[orgs]);
  await owner.query("DELETE FROM public.organization_memberships WHERE organization_id=ANY($1::bigint[])",[orgs]);
  if(users.length)await owner.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
  await owner.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);
 }
}finally{await owner.end();}});
test("PRODUCT03C actual versioned capability has narrow ownership, execute-only caller and unchanged general runtime ACLs",async()=>{
 const [f]=await rows("SELECT p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) AS owner,r.rolcanlogin,r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid='fmr_membership.decide(uuid,integer,bigint,bigint,text,text)'::regprocedure");
 assert.deepEqual(f,{prosecdef:true,proconfig:["search_path=pg_catalog, pg_temp"],owner:"fleet_master_membership_owner",rolcanlogin:false,rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false});
 const acl=await rows("SELECT role,has_schema_privilege(role,'fmr_membership','USAGE') AS schema_access,has_function_privilege(role,'fmr_membership.decide(uuid,integer,bigint,bigint,text,text)','EXECUTE') AS execute,has_column_privilege(role,'public.organization_memberships','status','UPDATE') AS status_write,has_column_privilege(role,'public.organization_memberships','role','UPDATE') AS role_write,has_any_column_privilege(role,'fmr_membership.decisions','INSERT,UPDATE,SELECT') AS audit_access FROM unnest(ARRAY['fleet_master_runtime','fleet_master_operations','fleet_master_operations_read','fleet_master_membership_executor']) AS roles(role)");
 assert.equal(acl.length,4);
 for(const x of acl)assert.deepEqual(x,{role:x.role,schema_access:x.role==="fleet_master_membership_executor",execute:x.role==="fleet_master_membership_executor",status_write:false,role_write:false,audit_access:false});
 for(const q of ["SELECT password FROM public.users","SELECT * FROM public.user_sessions","SELECT * FROM public.organization_memberships","UPDATE public.organization_memberships SET status='approved'","UPDATE public.users SET status='approved'","INSERT INTO fmr_membership.decisions(organization_id) VALUES(1)","DELETE FROM fmr_membership.decisions","UPDATE fmr_membership.decisions SET action='reject'","CREATE TABLE fmr_membership.probe(id int)","SET ROLE fleet_master_membership_owner"])await assert.rejects(executor.query(q),e=>e.code==="42501");
 await assert.rejects(runtime.query("SELECT fmr_membership.decide($1,$2,$3,$4,$5,$6)",[admin.sid,admin.user,A,approveTarget.id,"approve","Driver"]),e=>e.code==="42501");
 await assert.rejects(run(approveTarget,approve,token(admin),runtime),/Restricted membership executor required/);
});
test("PRODUCT03C approves exact bigint membership with audit and no global or peer changes",async()=>{
 const beforePeer=await get(peerShared);
 const globals=await rows("SELECT id,role,status FROM public.users WHERE id=ANY($1::int[]) ORDER BY id",[users]);
 const sessions=await rows("SELECT id,user_id,organization_id,membership_id,revoked_at,last_activity_at,expires_at FROM public.user_sessions WHERE organization_id=ANY($1::bigint[]) ORDER BY id",[orgs]);
 const result=await run(approveTarget);assert.equal(result.ok,true);assert.equal(result.proposal.targetMembershipId,"9007199254740993");
 const m=await get(approveTarget);assert.equal(m.status,"approved");assert.equal(m.role,"Driver");
 const [a]=await audit(approveTarget);assert.deepEqual({...a,decided_at:a.decided_at.toISOString()},{organization_id:A,target_membership_id:approveTarget.id,actor_membership_id:admin.id,action:"approve",previous_status:"pending",next_status:"approved",previous_role:null,next_role:"Driver",decided_at:new Date(result.decidedAt).toISOString()});
 assert.deepEqual(await get(peerShared),beforePeer);assert.deepEqual(await audit(peerShared),[]);
 assert.deepEqual(await rows("SELECT id,role,status FROM public.users WHERE id=ANY($1::int[]) ORDER BY id",[users]),globals);
 assert.deepEqual(await rows("SELECT id,user_id,organization_id,membership_id,revoked_at,last_activity_at,expires_at FROM public.user_sessions WHERE organization_id=ANY($1::bigint[]) ORDER BY id",[orgs]),sessions);
 denied(await run(approveTarget,reject),"MEMBERSHIP_STATE_CONFLICT");assert.equal((await audit(approveTarget)).length,1);
});
test("PRODUCT03C rejection preserves role and deactivated global identity",async()=>{
 const before=await get(rejectTarget);
 assert.equal((await run(rejectTarget,reject)).ok,true);
 const after=await get(rejectTarget);assert.equal(after.status,"rejected");assert.equal(after.role,before.role);assert.equal(after.employee_id,before.employee_id);
 const [a]=await audit(rejectTarget);assert.equal(a.action,"reject");assert.equal(a.previous_role,"Finance Manager");assert.equal(a.next_role,"Finance Manager");
 assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[rejectTarget.user]))[0].status,"deactivated");
});
test("PRODUCT03C denies malformed body, foreign/missing, self/admin, and invalid approval state",async()=>{
 for(const id of ["0","01","9223372036854775808",1])denied(await run(id),"INVALID_MEMBERSHIP_DECISION");
 for(const body of [{action:"approve",role:"admin"},{action:"reject",role:"Driver"},{action:"reject",organizationId:B}])denied(await run(unchangedTarget,body),"INVALID_MEMBERSHIP_DECISION");
 for(const m of [peerTarget,"9223372036854775807"])denied(await run(m),"MEMBERSHIP_NOT_FOUND");
 denied(await run(unchangedTarget,approve,token(peer)),"MEMBERSHIP_NOT_FOUND");
 for(const m of [admin,other,adminTarget])denied(await run(m),"MEMBERSHIP_ACCESS_DENIED");
 for(const m of [badTarget,nullTarget,tooLongTarget])denied(await run(m),"MEMBERSHIP_STATE_CONFLICT");
 assert.equal((await get(unchangedTarget)).status,"pending");assert.deepEqual(await audit(unchangedTarget),[]);
 assert.equal((await run(unicodeTarget)).ok,true);
});
test("PRODUCT03C live authority and JWT deny revoked, expired, idle, wrong scope and nonadmin actors",async()=>{
 const revoked=await session(admin,{revoked:true}),expired=await session(admin,{expiry:"-1 second"}),idle=await session(admin,{activity:"-11 minutes"});
 for(const t of [null,"invalid",token(admin,admin.sid,A,admin.user,"wrong"),token(admin,admin.sid,A,admin.user,secret,1),token(admin,revoked),token(admin,expired),token(admin,idle),token(admin,randomUUID()),token(admin,admin.sid,B),token(admin,admin.sid,A,other.user),token(driver),token(suspended),token(globalBad)])denied(await run(unchangedTarget,approve,t),"MEMBERSHIP_ACCESS_DENIED");
 assert.equal((await get(unchangedTarget)).status,"pending");assert.deepEqual(await audit(unchangedTarget),[]);
});
test("PRODUCT03C direct function validates live authority and input without relying on JS policy",async()=>{
 const direct=async(sid,user,org,id,action,role)=>(await executor.query("SELECT fmr_membership.decide($1,$2,$3,$4,$5,$6) AS decision",[sid,user,org,id,action,role])).rows[0].decision;
 denied(await direct(admin.sid,admin.user,A,unchangedTarget.id,"approve","admin"),"INVALID_MEMBERSHIP_DECISION");
 denied(await direct(admin.sid,admin.user,A,unchangedTarget.id,"reject","Driver"),"INVALID_MEMBERSHIP_DECISION");
 denied(await direct(admin.sid,admin.user,A,peerTarget.id,"reject",null),"MEMBERSHIP_NOT_FOUND");
 denied(await direct(driver.sid,driver.user,A,unchangedTarget.id,"reject",null),"MEMBERSHIP_ACCESS_DENIED");
 denied(await direct(admin.sid,other.user,A,unchangedTarget.id,"reject",null),"MEMBERSHIP_ACCESS_DENIED");
 assert.deepEqual(await audit(unchangedTarget),[]);
});
async function awaitBlocked(pids){
 for(let i=0;i<80;i++){const [r]=await rows("SELECT bool_and(cardinality(pg_blocking_pids(pid))>0) AS blocked FROM unnest($1::integer[]) AS p(pid)",[pids]);if(r.blocked)return;await new Promise(r=>setTimeout(r,25));}
 throw Error("Expected physical lock contention not observed");
}
test("PRODUCT03C competing physical sessions produce exactly one persisted decision", {timeout:15000},async()=>{
 const blocker=await owner.connect();let pending=[];
 try{
  await blocker.query("BEGIN");await blocker.query("SELECT 1 FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2 FOR UPDATE",[A,raceTarget.id]);
  const pa=(await executor.query("SELECT pg_backend_pid() AS pid")).rows[0].pid,pb=(await rival.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;assert.notEqual(pa,pb);
  pending=[run(raceTarget,approve,token(admin),executor),run(raceTarget,reject,token(other),rival)];const settled=Promise.allSettled(pending);
  await awaitBlocked([pa,pb]);await blocker.query("COMMIT");
  const result=await settled;assert.ok(result.every(x=>x.status==="fulfilled"),JSON.stringify(result));
  const values=result.map(x=>x.value);assert.equal(values.filter(x=>x.ok).length,1);assert.equal(values.filter(x=>!x.ok&&x.code==="MEMBERSHIP_STATE_CONFLICT").length,1);
  const winner=values.find(x=>x.ok),a=await audit(raceTarget);assert.equal(a.length,1);assert.equal(a[0].actor_membership_id,winner.proposal.actorMembershipId);assert.equal(a[0].next_status,(await get(raceTarget)).status);
 }finally{try{await blocker.query("ROLLBACK");}finally{blocker.release();await Promise.allSettled(pending);}}
});
test("PRODUCT03C real audit constraint failure rolls back status role and timestamp",async()=>{
 const before=await get(rollbackTarget);
 assert.match(rollbackTarget.id,/^[1-9]\d*$/);
 await owner.query("ALTER TABLE fmr_membership.decisions ADD CONSTRAINT product03c_synthetic_failure CHECK(target_membership_id<>"+rollbackTarget.id+")");
 try{await assert.rejects(run(rollbackTarget),e=>e.code==="23514"&&e.constraint==="product03c_synthetic_failure");assert.deepEqual(await get(rollbackTarget),before);assert.deepEqual(await audit(rollbackTarget),[]);}
 finally{await owner.query("ALTER TABLE fmr_membership.decisions DROP CONSTRAINT product03c_synthetic_failure");}
 assert.equal((await run(rollbackTarget,reject)).ok,true);
});
test("PRODUCT03C database session expiry during observed lock wait causes atomic rollback", {timeout:15000},async()=>{
 const blocker=await owner.connect();let pending;
 const before=await get(expiryTarget),sid=await session(admin,{expiry:"2 seconds"});
 try{
  await blocker.query("BEGIN");await blocker.query("SELECT 1 FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2 FOR UPDATE",[A,expiryTarget.id]);
  const pid=(await executor.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  pending=run(expiryTarget,approve,token(admin,sid));const settled=Promise.allSettled([pending]);
  await awaitBlocked([pid]);
  await new Promise(r=>setTimeout(r,2200));await blocker.query("COMMIT");
  const [v]=await settled;assert.equal(v.status,"fulfilled");denied(v.value,"MEMBERSHIP_ACCESS_DENIED");
  assert.deepEqual(await get(expiryTarget),before);assert.deepEqual(await audit(expiryTarget),[]);
 }finally{try{await blocker.query("ROLLBACK");}finally{blocker.release();if(pending)await Promise.allSettled([pending]);}}
});
test("PRODUCT03C unmounted interface preserves audit and denies duplicate decision",async()=>{
 denied(await run(approveTarget,reject),"MEMBERSHIP_STATE_CONFLICT");
 assert.equal((await audit(approveTarget)).length,1);
 assert.deepEqual(await audit(unchangedTarget),[]);
 console.log("PRODUCT03C_APPLICATION_MEMBERSHIP_MUTATION_VERIFIED");
});

test("ADMIN onboarding durable issuance is restricted, tenant scoped and concurrency safe for duplicate invitations",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
 const p=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:2});
 try{
  const input={email:"onboarding@example.invalid",employeeId:"INVITE-"+tag,role:"Driver"};
  const run=(actor,body=input)=>issueTenantInvitation(p,secret,token(actor),body);
  for(const actor of [driver,suspended,globalBad])assert.deepEqual(await run(actor),{ok:false,code:"ONBOARDING_ACCESS_DENIED"});
  assert.deepEqual(await run(admin,{...input,employeeId:"admin"}),{ok:false,code:"INVITATION_CONFLICT"});
  assert.deepEqual(await run(admin,{...input,organizationId:B}),{ok:false,code:"INVALID_INVITATION_INPUT"});
  const race=await Promise.all([run(admin),run(other)]);
  assert.equal(race.filter(x=>x.ok).length,1);
  assert.deepEqual(race.find(x=>!x.ok),{ok:false,code:"INVITATION_CONFLICT"});
  const issued=race.find(x=>x.ok);
  assert.equal(issued.organizationId,A);
  const peerIssued=await run(peer);assert.equal(peerIssued.ok,true);assert.equal(peerIssued.organizationId,B);
  const records=await rows("SELECT organization_id::text,invitation_id::text,credential_digest,actor_membership_id::text FROM fmr_onboarding.invitations WHERE employee_id=$1",[input.employeeId]);
  assert.equal(records.length,2);
  assert.equal(records.find(x=>x.organization_id===A).credential_digest,invitationDigest(issued.secret));
  assert.ok(!JSON.stringify(records).includes(issued.secret));
  assert.equal((await rows("SELECT count(*)::int n FROM public.organization_memberships WHERE employee_id=$1",[input.employeeId]))[0].n,0);
  for(const sql of ["SELECT * FROM fmr_onboarding.invitations","UPDATE fmr_onboarding.invitations SET email='x'","SELECT password FROM public.users","SET ROLE fleet_master_invitation_owner"])await assert.rejects(p.query(sql),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.issue(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_DURABLE_ISSUANCE_VERIFIED");
 }finally{await p.end();}
});

test("ADMIN existing-account invitation acceptance creates only a pending membership and consumes the credential atomically",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {acceptExistingInvitation}=require("../src/modules/accounts/tenant-invitation-accept.cjs");
 const issuerPool=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:1});
 const acceptPool=new Pool({...config,user:"fleet_master_invite_accept_executor",password:"ci_only_invite_accept_executor",max:2});
 const denial={ok:false,code:"INVITATION_ACCEPTANCE_DENIED"};
 try{
  const input={email:tag+"-peer@example.invalid",employeeId:"ACCEPT-"+tag,role:"Driver"};
  const invitation=await issueTenantInvitation(issuerPool,secret,token(admin),input);
  assert.equal(invitation.ok,true);
  const body={invitationId:invitation.invitationId,secret:invitation.secret};
  const accept=(actor,request=body)=>acceptExistingInvitation(acceptPool,secret,token(actor),request);
  assert.deepEqual(await accept(driver),denial);
  assert.deepEqual(await accept(peer,{...body,organizationId:A}),denial);
  assert.deepEqual(await accept(peer,{...body,secret:randomBytes(32).toString("base64url")}),denial);
  const expired=await issueTenantInvitation(issuerPool,secret,token(admin),{...input,employeeId:"EXPIRED-"+tag});
  await owner.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour' WHERE invitation_id=$1",[expired.invitationId]);
  // Set both timestamps from one reference to preserve exact 24-hour invariant.
  assert.deepEqual(await accept(peer,{invitationId:expired.invitationId,secret:expired.secret}),denial);
  const revoked=await issueTenantInvitation(issuerPool,secret,token(admin),{...input,employeeId:"REVOKED-"+tag});
  await owner.query("UPDATE fmr_onboarding.invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=$2 WHERE invitation_id=$1",[revoked.invitationId,admin.id]);
  assert.deepEqual(await accept(peer,{invitationId:revoked.invitationId,secret:revoked.secret}),denial);
  const race=await Promise.all([accept(peer),accept(peer)]);
  assert.equal(race.filter(x=>x.ok).length,1);assert.deepEqual(race.find(x=>!x.ok),denial);
  const accepted=race.find(x=>x.ok);
  assert.equal(accepted.organizationId,A);assert.equal(accepted.status,"pending");
  assert.deepEqual((await rows("SELECT organization_id::text,user_id,employee_id,role,status FROM public.organization_memberships WHERE membership_id=$1",[accepted.membershipId]))[0],{organization_id:A,user_id:peer.user,employee_id:input.employeeId,role:"Driver",status:"pending"});
  assert.equal((await rows("SELECT accepted_membership_id::text AS id FROM fmr_onboarding.invitations WHERE invitation_id=$1",[invitation.invitationId]))[0].id,accepted.membershipId);
  assert.equal((await rows("SELECT count(*)::int n FROM public.user_sessions WHERE organization_id=$1 AND user_id=$2",[A,peer.user]))[0].n,0);
  assert.deepEqual(await accept(peer),denial);
  const listed=(await issuerPool.query("SELECT fmr_onboarding.manage($1,$2,$3,'list',NULL,NULL) AS result",[admin.sid,admin.user,A])).rows[0].result;
  assert.equal(listed.ok,true);
  assert.equal(listed.rows.find(r=>r.invitationId===invitation.invitationId).status,"accepted");
  assert.deepEqual((await issuerPool.query("SELECT fmr_onboarding.manage($1,$2,$3,'revoke',$4,NULL) AS result",[admin.sid,admin.user,A,invitation.invitationId])).rows[0].result,{ok:false,code:"INVITATION_CONFLICT"});
  assert.equal((await get(peer)).status,"approved");
  const decision=await decideTenantMembership(executor,secret,token(admin),accepted.membershipId,{action:"approve",role:"Driver"});
  assert.equal(decision.ok,true);assert.equal((await get({org:A,id:accepted.membershipId})).status,"approved");
  for(const q of ["SELECT * FROM fmr_onboarding.invitations","SELECT password FROM public.users","INSERT INTO public.organization_memberships(organization_id) VALUES(1)","SET ROLE fleet_master_invite_accept_owner"])await assert.rejects(acceptPool.query(q),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.accept_existing(NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_EXISTING_ACCOUNT_ACCEPTANCE_VERIFIED");
 }finally{await Promise.all([issuerPool.end(),acceptPool.end()]);}
});

test("ADMIN new employee registration atomically creates pending identity and membership without changing existing accounts",async()=>{
 const bcrypt=require("bcryptjs");
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {registerInvitedEmployee}=require("../src/modules/accounts/tenant-invitation-register.cjs");
 const issuerPool=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:1});
 const registerPool=new Pool({...config,user:"fleet_master_invite_register_executor",password:"ci_only_invite_register_executor",max:2});
 const denial={ok:false,code:"INVITATION_REGISTRATION_DENIED"};
 const password=randomBytes(24).toString("base64url");
 const issue=async(email,employeeId)=>issueTenantInvitation(issuerPool,secret,token(admin),{email,employeeId,role:"Driver"});
 const body=invitation=>({invitationId:invitation.invitationId,secret:invitation.secret,firstname:"Synthetic",lastname:"Employee",password});
 try{
  const email=tag+"-new-account@example.invalid",employeeId="NEW-"+tag;
  const invitation=await issue(email,employeeId);assert.equal(invitation.ok,true);
  const input=body(invitation);
  assert.deepEqual(await registerInvitedEmployee(registerPool,{...input,organizationId:B}),denial);
  assert.deepEqual(await registerInvitedEmployee(registerPool,{...input,email:"other@example.invalid"}),denial);
  assert.deepEqual(await registerInvitedEmployee(registerPool,{...input,role:"admin"}),denial);
  assert.deepEqual(await registerInvitedEmployee(registerPool,{...input,password:"short"}),denial);
  assert.deepEqual(await registerInvitedEmployee(registerPool,{...input,secret:randomBytes(32).toString("base64url")}),denial);
  const race=await Promise.all([registerInvitedEmployee(registerPool,input),registerInvitedEmployee(registerPool,input)]);
  // Track newly created fixture identities before checking assertions so cleanup runs.
  const accounts=await rows("SELECT id,email,password,role,status,employee_id,firstname,lastname FROM public.users WHERE email=$1",[email]);
  for(const account of accounts)users.push(account.id);
  assert.equal(race.filter(x=>x.ok).length,1);assert.deepEqual(race.find(x=>!x.ok),denial);
  const registered=race.find(x=>x.ok);
  assert.equal(accounts.length,1);
  const {id,password:hash,...account}=accounts[0];
  assert.deepEqual(account,{email,role:null,status:"pending",employee_id:null,firstname:"Synthetic",lastname:"Employee"});
  assert.equal(bcrypt.getRounds(hash),12);assert.equal(await bcrypt.compare(password,hash),true);
  assert.equal(registered.organizationId,A);assert.equal(registered.status,"pending");
  assert.deepEqual((await rows("SELECT organization_id::text,user_id,employee_id,role,status FROM public.organization_memberships WHERE membership_id=$1",[registered.membershipId]))[0],{organization_id:A,user_id:id,employee_id:employeeId,role:"Driver",status:"pending"});
  assert.equal((await rows("SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id=$1",[id]))[0].n,0);
  assert.equal((await rows("SELECT accepted_membership_id::text AS id FROM fmr_onboarding.invitations WHERE invitation_id=$1",[invitation.invitationId]))[0].id,registered.membershipId);
  assert.deepEqual(await registerInvitedEmployee(registerPool,input),denial);
  const existingEmail=tag+"-peer@example.invalid";
  const existingBefore=(await rows("SELECT to_jsonb(u) AS row FROM public.users u WHERE email=$1",[existingEmail]))[0];
  const existing=await issue(existingEmail,"EXIST-"+tag);assert.equal(existing.ok,true);
  assert.deepEqual(await registerInvitedEmployee(registerPool,body(existing)),denial);
  assert.deepEqual((await rows("SELECT to_jsonb(u) AS row FROM public.users u WHERE email=$1",[existingEmail]))[0],existingBefore);
  const conflictEmail=tag+"-conflict-account@example.invalid",conflictId="LATE-"+tag;
  const collision=await issue(conflictEmail,conflictId);assert.equal(collision.ok,true);
  await member(A,"late-conflict",{employee:conflictId,role:"Driver",status:"pending"});
  assert.deepEqual(await registerInvitedEmployee(registerPool,body(collision)),denial);
  assert.equal((await rows("SELECT count(*)::int n FROM public.users WHERE email=$1",[conflictEmail]))[0].n,0);
  assert.equal((await rows("SELECT accepted_at FROM fmr_onboarding.invitations WHERE invitation_id=$1",[collision.invitationId]))[0].accepted_at,null);
  const expired=await issue(tag+"-expired-new@example.invalid","EXPNEW-"+tag);
  await owner.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour' WHERE invitation_id=$1",[expired.invitationId]);
  assert.deepEqual(await registerInvitedEmployee(registerPool,body(expired)),denial);
  const revoked=await issue(tag+"-revoked-new@example.invalid","REVNEW-"+tag);
  await owner.query("UPDATE fmr_onboarding.invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=$2 WHERE invitation_id=$1",[revoked.invitationId,admin.id]);
  assert.deepEqual(await registerInvitedEmployee(registerPool,body(revoked)),denial);
  assert.deepEqual(await decideTenantMembership(executor,secret,token(admin),registered.membershipId,{action:"approve",role:"Driver"}),{ok:false,code:"MEMBERSHIP_STATE_CONFLICT"});
  for(const q of ["SELECT password FROM public.users","SELECT * FROM fmr_onboarding.invitations","INSERT INTO public.users(email,password) VALUES('x','y')","SET ROLE fleet_master_invite_register_owner"])await assert.rejects(registerPool.query(q),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.register_new(NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_NEW_ACCOUNT_REGISTRATION_VERIFIED");
 }finally{await Promise.all([issuerPool.end(),registerPool.end()]);}
});

test("ADMIN trusted synthetic identity verification activates only the registered global account and leaves membership pending",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {registerInvitedEmployee}=require("../src/modules/accounts/tenant-invitation-register.cjs");
 const {activateVerifiedIdentity}=require("../src/modules/accounts/tenant-identity-activation.cjs");
 const issuerPool=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:1});
 const registerPool=new Pool({...config,user:"fleet_master_invite_register_executor",password:"ci_only_invite_register_executor",max:1});
 const verifyPool=new Pool({...config,user:"fleet_master_identity_verify_executor",password:"ci_only_identity_verify_executor",max:2});
 const key=randomBytes(48),wrongKey=randomBytes(48),denied={ok:false,code:"IDENTITY_VERIFICATION_DENIED"};
 try{
  const email=tag+"-verified-new@example.invalid",employeeId="VERIFY-"+tag;
  const invitation=await issueTenantInvitation(issuerPool,secret,token(admin),{email,employeeId,role:"Driver"});assert.equal(invitation.ok,true);
  const registered=await registerInvitedEmployee(registerPool,{invitationId:invitation.invitationId,secret:invitation.secret,firstname:"Verified",lastname:"Synthetic",password:randomBytes(24).toString("base64url")});
  const accounts=await rows("SELECT id,status,role,employee_id FROM public.users WHERE email=$1",[email]);for(const row of accounts)users.push(row.id);
  assert.equal(registered.ok,true);assert.equal(accounts.length,1);
  const user=accounts[0].id;
  const now=Math.floor(Date.now()/1000);
  const claims={iss:"fmr-disposable-identity-verifier",aud:"fmr-disposable-new-account-activation",jti:randomUUID(),sub:String(user),iat:now,exp:now+180,invitationId:invitation.invitationId,organizationId:A,membershipId:registered.membershipId,email,emailVerified:true};
  const sign=(changes={},signingKey=key)=>jwt.sign({...claims,...changes},signingKey,{algorithm:"HS256"});
  const verify=(proof)=>activateVerifiedIdentity(verifyPool,key,proof);
  assert.deepEqual(await verify(sign({},wrongKey)),denied);
  for(const changes of [{emailVerified:false},{email:"other@example.invalid"},{organizationId:B},{membershipId:peer.id},{sub:String(peer.user)},{invitationId:randomUUID()},{iat:now-120,exp:now-1},{exp:now+600},{aud:"wrong-purpose"},{iss:"wrong-issuer"}])assert.deepEqual(await verify(sign(changes)),denied);
  assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[user]))[0].status,"pending");
  assert.deepEqual(await decideTenantMembership(executor,secret,token(admin),registered.membershipId,{action:"approve",role:"Driver"}),{ok:false,code:"MEMBERSHIP_STATE_CONFLICT"});
  const signed=sign(),race=await Promise.all([verify(signed),verify(signed)]);
  assert.equal(race.filter(x=>x.ok).length,1);assert.deepEqual(race.find(x=>!x.ok),denied);
  assert.deepEqual(race.find(x=>x.ok),{ok:true,organizationId:A,membershipId:registered.membershipId,accountStatus:"approved",membershipStatus:"pending"});
  assert.deepEqual((await rows("SELECT status,role,employee_id FROM public.users WHERE id=$1",[user]))[0],{status:"approved",role:null,employee_id:null});
  assert.equal((await get({org:A,id:registered.membershipId})).status,"pending");
  assert.deepEqual((await rows("SELECT proof_id::text,organization_id::text,membership_id::text,user_id FROM fmr_onboarding.identity_verifications WHERE invitation_id=$1",[invitation.invitationId]))[0],{proof_id:claims.jti,organization_id:A,membership_id:registered.membershipId,user_id:user});
  assert.equal((await rows("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[user]))[0].n,0);
  assert.deepEqual(await verify(sign({jti:randomUUID()})),denied);
  assert.equal((await decideTenantMembership(executor,secret,token(admin),registered.membershipId,{action:"approve",role:"Driver"})).ok,true);
  assert.equal((await get({org:A,id:registered.membershipId})).status,"approved");
  assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[peer.user]))[0].status,"approved");
  for(const sql of ["SELECT * FROM fmr_onboarding.identity_verifications","SELECT password FROM public.users","UPDATE public.users SET status='approved'","SET ROLE fleet_master_identity_verify_owner"])await assert.rejects(verifyPool.query(sql),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.activate_verified_identity(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_SYNTHETIC_IDENTITY_ACTIVATION_VERIFIED");
 }finally{await Promise.all([issuerPool.end(),registerPool.end(),verifyPool.end()]);}
});

test("ADMIN invitation issuance and encrypted delivery are atomic with scope-bound credentials",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {openInvitationDelivery}=require("../src/modules/accounts/invitation-delivery-envelope.cjs");
 const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
 const p=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:2});
 const key=randomBytes(32),keyId="ci-"+tag;
 const email=tag+"-delivery@example.invalid",employeeId="DELIVERY-"+tag;
 const input={email,employeeId,role:"Driver"};
 const delivery={key,keyId};
 try{
  const denied=await issueTenantInvitation(p,secret,token(driver),input,delivery);assert.equal(denied.ok,false);
  const failedId="DELIVERY-ROLLBACK-"+tag;
  await assert.rejects(issueTenantInvitation(p,secret,token(admin),{...input,employeeId:failedId},{key:randomBytes(16),keyId}));
  assert.equal((await rows("SELECT count(*)::int n FROM fmr_onboarding.invitations WHERE organization_id=$1 AND employee_id=$2",[A,failedId]))[0].n,0);
  const race=await Promise.all([issueTenantInvitation(p,secret,token(admin),input,delivery),issueTenantInvitation(p,secret,token(other),input,delivery)]);
  assert.equal(race.filter(r=>r.ok).length,1);
  const issued=race.find(r=>r.ok);assert.equal(issued.deliveryStatus,"queued");assert.equal(Object.hasOwn(issued,"secret"),false);
  const scope={organizationId:A,invitationId:issued.invitationId};
  const records=await rows("SELECT key_id,nonce,auth_tag,ciphertext FROM fmr_onboarding.invitation_delivery WHERE organization_id=$1 AND invitation_id=$2",[A,issued.invitationId]);
  assert.equal(records.length,1);
  const row=records[0],envelope={version:1,keyId:row.key_id,nonce:row.nonce,tag:row.auth_tag,ciphertext:row.ciphertext};
  const decoded=openInvitationDelivery(key,keyId,scope,envelope);
  assert.equal(decoded.email,email);assert.equal(decoded.expiresAt,issued.expiresAt);
  assert.equal((await rows("SELECT credential_digest FROM fmr_onboarding.invitations WHERE organization_id=$1 AND invitation_id=$2",[A,issued.invitationId]))[0].credential_digest,invitationDigest(decoded.secret));
  assert.ok(!JSON.stringify(row).includes(decoded.secret));assert.ok(!JSON.stringify(row).includes(email));
  assert.throws(()=>openInvitationDelivery(randomBytes(32),keyId,scope,envelope));
  assert.throws(()=>openInvitationDelivery(key,keyId,{...scope,organizationId:B},envelope));
  assert.throws(()=>openInvitationDelivery(key,keyId,{...scope,invitationId:randomUUID()},envelope));
  assert.throws(()=>openInvitationDelivery(key,keyId,scope,{...envelope,tag:(envelope.tag[0]==="0"?"1":"0")+envelope.tag.slice(1)}));
  // A committed invitation cannot be queued later or overwritten, even by its issuer.
  assert.equal((await p.query("SELECT fmr_onboarding.enqueue_invitation($1,$2,$3,$4,$5,$6,$7,$8) AS queued",[admin.sid,admin.user,A,issued.invitationId,keyId,row.nonce,row.auth_tag,row.ciphertext])).rows[0].queued,false);
  for(const q of ["SELECT * FROM fmr_onboarding.invitation_delivery","UPDATE fmr_onboarding.invitation_delivery SET ciphertext='00'","SET ROLE fleet_master_delivery_enqueue_owner"])await assert.rejects(p.query(q),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.enqueue_invitation(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_ENCRYPTED_DELIVERY_OUTBOX_VERIFIED");
 }finally{await p.end();}
});

test("ADMIN restricted delivery worker claims once and records only synthetic delivery outcomes",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {processSyntheticDelivery}=require("../src/modules/accounts/invitation-delivery-worker.cjs");
 const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
 const p=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:1});
 const w=new Pool({...config,user:"fleet_master_delivery_worker_executor",password:"ci_only_delivery_worker_executor",max:2});
 const key=randomBytes(32),keyId="worker-"+tag,mailbox=new Map();
 const issue=async suffix=>{const result=await issueTenantInvitation(p,secret,token(admin),{email:tag+"-"+suffix+"@example.invalid",employeeId:"WORKER-"+suffix+"-"+tag,role:"Driver"},{key,keyId});assert.equal(result.ok,true);return {organizationId:A,invitationId:result.invitationId};};
 const deliver=(scope,k=key)=>processSyntheticDelivery(w,k,keyId,scope,mailbox);
 const row=async scope=>(await rows("SELECT state,attempt_id::text,claimed_at,finished_at FROM fmr_onboarding.invitation_delivery WHERE organization_id=$1 AND invitation_id=$2",[scope.organizationId,scope.invitationId]))[0];
 try{
  const scope=await issue("race");
  assert.deepEqual(await deliver({...scope,organizationId:B}),{ok:false,status:"not_claimed"});
  const race=await Promise.all([deliver(scope),deliver(scope)]);
  assert.equal(race.filter(r=>r.ok).length,1);assert.equal(mailbox.size,1);
  const accepted=race.find(r=>r.ok),record=await row(scope);
  assert.equal(record.state,"simulated_delivered");assert.equal(record.attempt_id,accepted.attemptId);assert.ok(record.claimed_at&&record.finished_at);
  const item=mailbox.get(accepted.attemptId);
  assert.equal(item.email,tag+"-race@example.invalid");
  assert.equal((await rows("SELECT credential_digest FROM fmr_onboarding.invitations WHERE invitation_id=$1",[scope.invitationId]))[0].credential_digest,invitationDigest(item.secret));
  assert.equal(Object.hasOwn(accepted,"secret"),false);
  assert.deepEqual(await deliver(scope),{ok:false,status:"not_claimed"});
  const tampered=await issue("wrong-key");
  assert.equal((await deliver(tampered,randomBytes(32))).status,"blocked");assert.equal((await row(tampered)).state,"blocked");
  assert.deepEqual(await deliver(tampered),{ok:false,status:"not_claimed"});
  const revoked=await issue("revoked");
  await owner.query("UPDATE fmr_onboarding.invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=$2 WHERE invitation_id=$1",[revoked.invitationId,admin.id]);
  assert.deepEqual(await deliver(revoked),{ok:false,status:"not_claimed"});
  const expired=await issue("expired");
  await owner.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour' WHERE invitation_id=$1",[expired.invitationId]);
  assert.deepEqual(await deliver(expired),{ok:false,status:"not_claimed"});
  const uncertain=await issue("interrupted"),attempt=randomUUID();
  const claimed=await w.query("SELECT fmr_onboarding.claim_delivery($1,$2,$3) AS result",[A,uncertain.invitationId,attempt]);
  assert.equal(claimed.rows[0].result.ok,true);
  assert.deepEqual(await deliver(uncertain),{ok:false,status:"not_claimed"});
  assert.equal((await w.query("SELECT fmr_onboarding.finish_delivery($1,$2,$3,'unconfirmed') AS finished",[A,uncertain.invitationId,randomUUID()])).rows[0].finished,false);
  assert.equal((await w.query("SELECT fmr_onboarding.finish_delivery($1,$2,$3,'unconfirmed') AS finished",[A,uncertain.invitationId,attempt])).rows[0].finished,true);
  assert.equal((await row(uncertain)).state,"unconfirmed");assert.equal(mailbox.size,1);
  for(const q of ["SELECT * FROM fmr_onboarding.invitation_delivery","SELECT credential_digest FROM fmr_onboarding.invitations","UPDATE fmr_onboarding.invitation_delivery SET state='queued'","SET ROLE fleet_master_delivery_worker_owner"])await assert.rejects(w.query(q),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.claim_delivery(NULL,NULL,NULL)"),e=>e.code==="42501");
  // Read the persisted states through the same tenant-admin contract as the HTTP UI.
  async function listAll(actor,org){
   const items=[];let after=null;
   do{
    const q=await p.query("SELECT fmr_onboarding.manage($1,$2,$3,'list',NULL,$4) AS result",[actor.sid,actor.user,org,after]);
    const r=q.rows[0].result;assert.equal(r.ok,true);assert.equal(r.organizationId,org);
    items.push(...r.rows);after=r.nextCursor;assert.ok(items.length<=250);
   }while(after!==null);
   return items;
  }
  const statuses=await listAll(admin,A);
  for(const [s,expected] of [[scope,"simulated_delivered"],[tampered,"blocked"],[uncertain,"unconfirmed"],[revoked,"queued"],[expired,"queued"]]){
   const entry=statuses.find(x=>x.invitationId===s.invitationId);assert.ok(entry);
   assert.equal(entry.deliveryStatus,expected);
   assert.ok(entry.deliveryQueuedAt);
   assert.equal(entry.deliveryClaimedAt!==null,expected!=="queued");
   assert.equal(entry.deliveryFinishedAt!==null,expected!=="queued");
   for(const field of ["secret","credential_digest","digest","ciphertext","nonce","auth_tag","key_id","attempt_id"])assert.equal(Object.hasOwn(entry,field),false);
  }
  const queued=await issue("queued");
  const inProgress=await issue("in-progress");
  assert.equal((await w.query("SELECT fmr_onboarding.claim_delivery($1,$2,$3) AS result",[A,inProgress.invitationId,randomUUID()])).rows[0].result.ok,true);
  const recordOnly=await issueTenantInvitation(p,secret,token(admin),{email:tag+"-record-only@example.invalid",employeeId:"RECORD-"+tag,role:"Driver"});
  assert.equal(recordOnly.ok,true);
  const all=await listAll(admin,A);
  assert.equal(all.find(r=>r.invitationId===queued.invitationId).deliveryStatus,"queued");
  assert.equal(all.find(r=>r.invitationId===inProgress.invitationId).deliveryStatus,"claimed");
  const notQueued=all.find(r=>r.invitationId===recordOnly.invitationId);
  assert.equal(notQueued.deliveryStatus,"not_queued");assert.equal(notQueued.deliveryQueuedAt,null);assert.equal(notQueued.deliveryClaimedAt,null);assert.equal(notQueued.deliveryFinishedAt,null);
  assert.ok(!(await listAll(peer,B)).some(r=>r.invitationId===scope.invitationId));
  assert.equal((await p.query("SELECT fmr_onboarding.manage($1,$2,$3,'list',NULL,NULL) AS result",[driver.sid,driver.user,A])).rows[0].result.ok,false);
  assert.equal((await p.query("SELECT fmr_onboarding.manage($1,$2,$3,'list',NULL,NULL) AS result",[peer.sid,peer.user,A])).rows[0].result.ok,false);
  await assert.rejects(p.query("SELECT ciphertext FROM fmr_onboarding.invitation_delivery"),e=>e.code==="42501");
  console.log("ADMIN_INVITATION_DELIVERY_STATUS_VERIFIED");
  console.log("ADMIN_ONBOARDING_SYNTHETIC_DELIVERY_PROCESSOR_VERIFIED");
 }finally{mailbox.clear();await Promise.all([p.end(),w.end()]);}
});

test("ADMIN separate one-time email challenge activates a new global identity and preserves pending tenant approval",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {registerInvitedEmployee}=require("../src/modules/accounts/tenant-invitation-register.cjs");
 const {issueEmailChallenge,consumeEmailChallenge}=require("../src/modules/accounts/tenant-email-challenge.cjs");
 const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
 const inv=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:1});
 const reg=new Pool({...config,user:"fleet_master_invite_register_executor",password:"ci_only_invite_register_executor",max:1});
 const issue=new Pool({...config,user:"fleet_master_email_challenge_issuer",password:"ci_only_email_challenge_issuer",max:2});
 const consume=new Pool({...config,user:"fleet_master_email_challenge_consumer",password:"ci_only_email_challenge_consumer",max:2});
 const denied={ok:false,code:"EMAIL_CHALLENGE_DENIED"};
 async function create(suffix){
  const email=tag+"-email-"+suffix+"@example.invalid";
  const i=await issueTenantInvitation(inv,secret,token(admin),{email,employeeId:"EMAIL-"+suffix+"-"+tag,role:"Driver"});assert.equal(i.ok,true);
  const registered=await registerInvitedEmployee(reg,{invitationId:i.invitationId,secret:i.secret,firstname:"Email",lastname:"Synthetic",password:randomBytes(24).toString("base64url")});
  const accounts=await rows("SELECT id FROM public.users WHERE email=$1",[email]);for(const a of accounts)users.push(a.id);
  assert.equal(registered.ok,true);assert.equal(accounts.length,1);
  return {scope:{organizationId:A,invitationId:i.invitationId},user:accounts[0].id,membershipId:registered.membershipId,email,invitationSecret:i.secret};
 }
 const claim=c=>({challengeId:c.challengeId,secret:c.secret});
 try{
  const a=await create("valid");
  assert.deepEqual(await issueEmailChallenge(issue,{...a.scope,organizationId:B}),denied);
  const issued=await Promise.all([issueEmailChallenge(issue,a.scope),issueEmailChallenge(issue,a.scope)]);
  assert.equal(issued.filter(r=>r.ok).length,1);
  const c=issued.find(r=>r.ok);assert.equal(c.email,a.email);assert.notEqual(c.secret,a.invitationSecret);
  const stored=(await rows("SELECT credential_digest,consumed_at,expires_at=issued_at+interval '10 minutes' AS ttl FROM fmr_onboarding.email_challenges WHERE challenge_id=$1",[c.challengeId]))[0];
  assert.deepEqual(stored,{credential_digest:invitationDigest(c.secret),consumed_at:null,ttl:true});
  assert.deepEqual(await consumeEmailChallenge(consume,{...claim(c),organizationId:B}),denied);
  assert.deepEqual(await consumeEmailChallenge(consume,{challengeId:c.challengeId,secret:a.invitationSecret}),denied);
  assert.deepEqual(await consumeEmailChallenge(consume,{challengeId:c.challengeId,secret:randomBytes(32).toString("base64url")}),denied);
  const race=await Promise.all([consumeEmailChallenge(consume,claim(c)),consumeEmailChallenge(consume,claim(c))]);
  assert.equal(race.filter(r=>r.ok).length,1);assert.deepEqual(race.find(r=>!r.ok),denied);
  assert.deepEqual(race.find(r=>r.ok),{ok:true,organizationId:A,membershipId:a.membershipId,accountStatus:"approved",membershipStatus:"pending"});
  assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[a.user]))[0].status,"approved");
  assert.equal((await get({org:A,id:a.membershipId})).status,"pending");
  assert.ok((await rows("SELECT consumed_at FROM fmr_onboarding.email_challenges WHERE challenge_id=$1",[c.challengeId]))[0].consumed_at);
  assert.equal((await rows("SELECT count(*)::int n FROM fmr_onboarding.identity_verifications WHERE proof_id=$1 AND user_id=$2",[c.challengeId,a.user]))[0].n,1);
  assert.equal((await rows("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[a.user]))[0].n,0);
  assert.deepEqual(await consumeEmailChallenge(consume,claim(c)),denied);
  assert.deepEqual(await issueEmailChallenge(issue,a.scope),denied);
  assert.equal((await decideTenantMembership(executor,secret,token(admin),a.membershipId,{action:"approve",role:"Driver"})).ok,true);
  const b=await create("expired"),expired=await issueEmailChallenge(issue,b.scope);assert.equal(expired.ok,true);
  await owner.query("UPDATE fmr_onboarding.email_challenges SET issued_at=statement_timestamp()-interval '11 minutes',expires_at=statement_timestamp()-interval '1 minute' WHERE challenge_id=$1",[expired.challengeId]);
  assert.deepEqual(await consumeEmailChallenge(consume,claim(expired)),denied);
  assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[b.user]))[0].status,"pending");
  const d=await create("revoked"),revoked=await issueEmailChallenge(issue,d.scope);assert.equal(revoked.ok,true);
  await owner.query("UPDATE fmr_onboarding.email_challenges SET revoked_at=clock_timestamp() WHERE challenge_id=$1",[revoked.challengeId]);
  assert.deepEqual(await consumeEmailChallenge(consume,claim(revoked)),denied);
  assert.equal((await rows("SELECT status FROM public.users WHERE id=$1",[d.user]))[0].status,"pending");
  for(const p of [issue,consume]){
   await assert.rejects(p.query("SELECT * FROM fmr_onboarding.email_challenges"),e=>e.code==="42501");
   await assert.rejects(p.query("UPDATE public.users SET status='approved'"),e=>e.code==="42501");
   await assert.rejects(p.query("SET ROLE fleet_master_email_challenge_owner"),e=>e.code==="42501");
  }
  await assert.rejects(issue.query("SELECT fmr_onboarding.consume_email_challenge(NULL,NULL)"),e=>e.code==="42501");
  await assert.rejects(consume.query("SELECT fmr_onboarding.issue_email_challenge(NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.consume_email_challenge(NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_ONE_TIME_EMAIL_CHALLENGE_VERIFIED");
 }finally{await Promise.all([inv.end(),reg.end(),issue.end(),consume.end()]);}
});

test("ADMIN expired invitation and verification renewal preserves old generations and admits only one successor",async()=>{
 const {issueTenantInvitation}=require("../src/modules/accounts/tenant-invitation-issue.cjs");
 const {registerInvitedEmployee}=require("../src/modules/accounts/tenant-invitation-register.cjs");
 const {issueEmailChallenge,consumeEmailChallenge}=require("../src/modules/accounts/tenant-email-challenge.cjs");
 const {renewExpiredInvitation,renewExpiredEmailChallenge}=require("../src/modules/accounts/tenant-onboarding-renewal.cjs");
 const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
 const inv=new Pool({...config,user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",max:2});
 const reg=new Pool({...config,user:"fleet_master_invite_register_executor",password:"ci_only_invite_register_executor",max:1});
 const issue=new Pool({...config,user:"fleet_master_email_challenge_issuer",password:"ci_only_email_challenge_issuer",max:2});
 const consume=new Pool({...config,user:"fleet_master_email_challenge_consumer",password:"ci_only_email_challenge_consumer",max:1});
 const denied={ok:false,code:"CREDENTIAL_RENEWAL_DENIED"};
 const email=tag+"-renewal@example.invalid",employeeId="RENEWAL-"+tag;
 const input={email,employeeId,role:"Driver"};
 const renew=(id,actor=admin)=>renewExpiredInvitation(inv,secret,token(actor),id);
 const renewChallenge=(id,org=A)=>renewExpiredEmailChallenge(issue,{organizationId:org,challengeId:id});
 try{
  const old=await issueTenantInvitation(inv,secret,token(admin),input);assert.equal(old.ok,true);
  assert.deepEqual(await renew(old.invitationId),denied);
  await owner.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour' WHERE invitation_id=$1",[old.invitationId]);
  assert.deepEqual(await renew(old.invitationId,peer),denied);
  assert.deepEqual(await renew(old.invitationId,driver),denied);
  const oldRow=(await rows("SELECT credential_digest,expires_at FROM fmr_onboarding.invitations WHERE invitation_id=$1",[old.invitationId]))[0];
  const race=await Promise.all([renew(old.invitationId),renew(old.invitationId,other)]);
  assert.equal(race.filter(r=>r.ok).length,1);assert.deepEqual(race.find(r=>!r.ok),denied);
  const next=race.find(r=>r.ok);assert.notEqual(next.secret,old.secret);assert.notEqual(next.invitationId,old.invitationId);assert.equal(next.email,email);
  const generations=await rows("SELECT invitation_id::text,renewed_from_invitation_id::text,superseded_at,credential_digest,expires_at,employee_id,email,requested_role FROM fmr_onboarding.invitations WHERE organization_id=$1 AND employee_id=$2 ORDER BY issued_at",[A,employeeId]);
  assert.equal(generations.length,2);assert.ok(generations[0].superseded_at);assert.equal(generations[0].credential_digest,oldRow.credential_digest);assert.deepEqual(generations[0].expires_at,oldRow.expires_at);
  assert.equal(generations[1].renewed_from_invitation_id,old.invitationId);assert.equal(generations[1].credential_digest,invitationDigest(next.secret));assert.equal(generations[1].superseded_at,null);
  assert.equal(generations[1].employee_id,employeeId);assert.equal(generations[1].email,email);assert.equal(generations[1].requested_role,"Driver");
  assert.deepEqual(await renew(old.invitationId),denied);
  assert.equal((await issueTenantInvitation(inv,secret,token(admin),input)).ok,false);
  const registration=credential=>({invitationId:credential.invitationId,secret:credential.secret,firstname:"Renewed",lastname:"Employee",password:randomBytes(24).toString("base64url")});
  assert.equal((await registerInvitedEmployee(reg,registration(old))).ok,false);
  const created=await registerInvitedEmployee(reg,registration(next));
  const user=(await rows("SELECT id FROM public.users WHERE email=$1",[email]))[0];if(user)users.push(user.id);
  assert.equal(created.ok,true);
  assert.deepEqual(await renew(next.invitationId),denied);
  const first=await issueEmailChallenge(issue,{organizationId:A,invitationId:next.invitationId});assert.equal(first.ok,true);
  assert.deepEqual(await renewChallenge(first.challengeId),denied);
  await owner.query("UPDATE fmr_onboarding.email_challenges SET issued_at=statement_timestamp()-interval '11 minutes',expires_at=statement_timestamp()-interval '1 minute' WHERE challenge_id=$1",[first.challengeId]);
  assert.deepEqual(await renewChallenge(first.challengeId,B),denied);
  const secondRace=await Promise.all([renewChallenge(first.challengeId),renewChallenge(first.challengeId)]);
  assert.equal(secondRace.filter(r=>r.ok).length,1);assert.deepEqual(secondRace.find(r=>!r.ok),denied);
  const second=secondRace.find(r=>r.ok);assert.notEqual(first.secret,second.secret);assert.notEqual(first.challengeId,second.challengeId);
  const history=await rows("SELECT challenge_id::text,renewed_from_challenge_id::text,superseded_at,credential_digest FROM fmr_onboarding.email_challenges WHERE organization_id=$1 AND invitation_id=$2 ORDER BY issued_at",[A,next.invitationId]);
  assert.equal(history.length,2);assert.ok(history[0].superseded_at);assert.equal(history[0].credential_digest,invitationDigest(first.secret));
  assert.equal(history[1].renewed_from_challenge_id,first.challengeId);assert.equal(history[1].credential_digest,invitationDigest(second.secret));assert.equal(history[1].superseded_at,null);
  assert.deepEqual(await renewChallenge(first.challengeId),denied);
  assert.equal((await issueEmailChallenge(issue,{organizationId:A,invitationId:next.invitationId})).ok,false);
  assert.equal((await consumeEmailChallenge(consume,{challengeId:first.challengeId,secret:first.secret})).ok,false);
  assert.equal((await consumeEmailChallenge(consume,{challengeId:second.challengeId,secret:second.secret})).ok,true);
  assert.equal((await get({org:A,id:created.membershipId})).status,"pending");
  assert.deepEqual(await renewChallenge(second.challengeId),denied);
  const revoked=await issueTenantInvitation(inv,secret,token(admin),{...input,employeeId:"REV-RENEW-"+tag});assert.equal(revoked.ok,true);
  await owner.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour',revoked_at=clock_timestamp(),revoked_by_membership_id=$2 WHERE invitation_id=$1",[revoked.invitationId,admin.id]);
  assert.deepEqual(await renew(revoked.invitationId),denied);
  await assert.rejects(inv.query("UPDATE fmr_onboarding.invitations SET superseded_at=clock_timestamp()"),e=>e.code==="42501");
  await assert.rejects(issue.query("UPDATE fmr_onboarding.email_challenges SET superseded_at=clock_timestamp()"),e=>e.code==="42501");
  await assert.rejects(runtime.query("SELECT fmr_onboarding.renew_invitation(NULL,NULL,NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  await assert.rejects(consume.query("SELECT fmr_onboarding.renew_email_challenge(NULL,NULL,NULL,NULL)"),e=>e.code==="42501");
  console.log("ADMIN_ONBOARDING_EXPIRED_CREDENTIAL_RENEWAL_VERIFIED");
 }finally{await Promise.all([inv.end(),reg.end(),issue.end(),consume.end()]);}
});

"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {Pool}=require("pg");
const env=process.env,db="fleet_master_assignment_test";
if(env.CI!=="true"||env.RUN_ADM05A_INTEGRATION!=="1"||env.DATABASE_URL||env.db_host!=="127.0.0.1"||
 (env.DB_HOST??env.db_host)!=="127.0.0.1"||env.db_name!==db||env.DB_NAME!==db||
 env.db_user!=="fleet_master_ci"||env.db_password!=="ci_only_app_password"||!/^\d+$/.test(env.db_port??""))throw Error("ADM05A disposable CI only");
const config={host:"127.0.0.1",port:Number(env.db_port),database:db,ssl:false,connectionTimeoutMillis:5000};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const executor=new Pool({...config,user:"fleet_master_membership_executor",password:"ci_only_membership_executor"});
const reader=new Pool({...config,user:"fleet_master_audit_reader",password:"ci_only_audit_reader",max:2});
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
const query="SELECT fmr_membership.read_audit_history($1::uuid,$2::integer,$3::bigint,$4::bigint,$5::bigint,$6::integer) AS result";
const tag=randomUUID().replaceAll("-","").slice(0,16),orgs=[],users=[];
let A,B,admin,other,peer,driver,target,shared,empty,rejected,race,verified=false;
const rows=async(q,p=[]) => (await owner.query(q,p)).rows;
async function org(suffix){
 const [{organization_id:id}]=await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('Audit fixture',$1,'active') RETURNING organization_id",[tag+"-"+suffix]);orgs.push(id);return id;
}
async function member(org,suffix,{role="Driver",status="approved",user,exactId}={}){
 if(user===undefined){const [u]=await rows("INSERT INTO public.users(email,password,employee_id,role,status) VALUES($1,$2,$3,'Driver','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid","synthetic-"+tag,tag+"-"+suffix]);user=u.id;users.push(user);}
 const args=[org,user,suffix,role,status];
 const sql=exactId===undefined?"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES($1,$2,$3,$4,$5) RETURNING membership_id":"INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status,membership_id) OVERRIDING SYSTEM VALUE VALUES($1,$2,$3,$4,$5,$6) RETURNING membership_id";
 const [{membership_id:id}]=await rows(sql,exactId===undefined?args:[...args,exactId]);return {org,user,id};
}
async function session(m,{expiry="1 hour",idle="0 seconds",revoked=false}={}){
 const sid=randomUUID();
 await owner.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at,last_activity_at,revoked_at) VALUES($1,$2,$3,$4,clock_timestamp()+$5::interval,clock_timestamp()-$6::interval,CASE WHEN $7 THEN clock_timestamp() ELSE NULL END)",[sid,m.user,m.org,m.id,expiry,idle,revoked]);return sid;
}
const args=(m,actor=admin,after="-1",limit=50)=>[actor.sid,actor.user,actor.org,m.id,after,limit];
async function read(m,actor=admin,after="-1",limit=50){
 const c=await reader.connect();try{
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");
  await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='5s'");
  const result=(await c.query(query,args(m,actor,after,limit))).rows[0].result;
  await c.query("COMMIT");return result;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
const deny=(r,code)=>assert.deepEqual(r,{ok:false,code});
async function decide(m,actor,action,role=null){
 const r=(await executor.query("SELECT fmr_membership.decide($1,$2,$3,$4,$5,$6) AS result",[actor.sid,actor.user,actor.org,m.id,action,role])).rows[0].result;
 assert.equal(r.ok,true);
}
async function change(m,actor,action,version){
 const r=(await executor.query("SELECT fmr_membership.transition_lifecycle($1,$2,$3,$4,$5,$6,$7) AS result",[actor.sid,actor.user,actor.org,m.id,action,version,randomUUID()])).rows[0].result;
 assert.equal(r.ok,true);return r;
}
async function snapshot(){
 return {decisions:await rows("SELECT * FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[]) ORDER BY organization_id,target_membership_id",[orgs]),
 lifecycle:await rows("SELECT * FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[]) ORDER BY organization_id,target_membership_id,version",[orgs]),
 memberships:await rows("SELECT * FROM public.organization_memberships WHERE organization_id=ANY($1::bigint[]) ORDER BY organization_id,membership_id",[orgs]),
 sessions:await rows("SELECT * FROM public.user_sessions WHERE organization_id=ANY($1::bigint[]) ORDER BY id",[orgs])};
}
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db,login:"fleet_master_ci"});
 assert.equal((await rows("SELECT count(*)::int AS n FROM public.schema_migrations WHERE filename='0024_membership_audit_history.sql'"))[0].n,1);
 assert.deepEqual((await reader.query("SELECT current_database() AS db,session_user AS login")).rows[0],{db,login:"fleet_master_audit_reader"});
 verified=true;
 A=await org("a");B=await org("b");
 admin=await member(A,"admin",{role:"admin"});other=await member(A,"other",{role:"admin"});peer=await member(B,"peer",{role:"admin"});
 driver=await member(A,"driver");race=await member(A,"race",{role:"admin"});
 target=await member(A,"history",{role:null,status:"pending",exactId:"9007199254741995"});
 shared=await member(B,"history",{user:target.user,role:null,status:"pending"});
 empty=await member(A,"legacy",{status:"deactivated"});rejected=await member(A,"rejected",{role:null,status:"pending"});
 for(const m of [admin,other,peer,driver,race])m.sid=await session(m);
 await decide(target,admin,"approve","Driver");target.sid=await session(target);
 await change(target,other,"deactivate","0");await change(target,admin,"reactivate","1");await change(target,other,"deactivate","2");
 await decide(shared,peer,"approve","Driver");await decide(rejected,other,"reject");
});
after(async()=>{try{
 await Promise.all([reader.end(),executor.end(),runtime.end()]);
 if(verified&&orgs.length){
  for(const table of ["fmr_membership.lifecycle_events","fmr_membership.decisions","public.user_sessions","public.organization_memberships","public.organizations"])await owner.query("DELETE FROM "+table+" WHERE organization_id=ANY($1::bigint[])",[orgs]);
  if(users.length)await owner.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
 }
}finally{await owner.end();}});
test("ADM05A dedicated reader and owner are least privilege; ordinary runtime unchanged",async()=>{
 const fn="fmr_membership.read_audit_history(uuid,integer,bigint,bigint,bigint,integer)";
 const [f]=await rows("SELECT prosecdef,pg_get_userbyid(proowner) AS owner,proconfig FROM pg_proc WHERE oid=$1::regprocedure",[fn]);
 assert.deepEqual(f,{prosecdef:true,owner:"fleet_master_audit_owner",proconfig:["search_path=pg_catalog, pg_temp"]});
 const roles=await rows("SELECT rolname,rolcanlogin,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolinherit,rolreplication,EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname<>p.rolname AND pg_has_role(p.oid,r.oid,'MEMBER')) AS inherited FROM pg_roles p WHERE rolname IN ('fleet_master_audit_owner','fleet_master_audit_reader')");
 assert.equal(roles.length,2);
 for(const {rolname,rolcanlogin,...rest} of roles){assert.equal(rolcanlogin,rolname==="fleet_master_audit_reader");assert.ok(Object.values(rest).every(v=>v===false));}
 const acls=await rows("SELECT role,has_function_privilege(role,$1,'EXECUTE') AS execute,has_any_column_privilege(role,'fmr_membership.decisions','SELECT') AS decision_read,has_any_column_privilege(role,'fmr_membership.lifecycle_events','SELECT') AS lifecycle_read FROM unnest(ARRAY['fleet_master_runtime','fleet_master_operations','fleet_master_operations_read','fleet_master_membership_executor','fleet_master_audit_reader','fleet_master_audit_owner']) AS roles(role)",[fn]);
 for(const a of acls)assert.deepEqual(a,{role:a.role,execute:["fleet_master_audit_reader","fleet_master_audit_owner"].includes(a.role),decision_read:a.role==="fleet_master_audit_owner",lifecycle_read:a.role==="fleet_master_audit_owner"});
 const writes=await rows("SELECT role,EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','fmr_membership') AND c.relkind IN ('r','p','v','m','f') AND (has_any_column_privilege(role,c.oid,'INSERT,UPDATE,REFERENCES') OR has_table_privilege(role,c.oid,'DELETE,TRUNCATE,TRIGGER'))) AS mutation,has_column_privilege(role,'public.users','password','SELECT') AS password_read,has_column_privilege(role,'public.user_sessions','token_digest','SELECT') AS digest_read,has_schema_privilege(role,'fmr_membership','CREATE') AS schema_create FROM unnest(ARRAY['fleet_master_audit_owner','fleet_master_audit_reader']) AS roles(role)");
 for(const w of writes)assert.deepEqual(w,{role:w.role,mutation:false,password_read:false,digest_read:false,schema_create:false});
 for(const q of ["SELECT * FROM fmr_membership.decisions","SELECT * FROM fmr_membership.lifecycle_events","SELECT * FROM public.user_sessions","SELECT * FROM public.organization_memberships","SELECT password FROM public.users","UPDATE fmr_membership.lifecycle_events SET action='reactivate'","DELETE FROM fmr_membership.decisions","INSERT INTO fmr_membership.lifecycle_events DEFAULT VALUES","SET ROLE fleet_master_audit_owner","SET ROLE fleet_master_membership_executor"])await assert.rejects(reader.query(q),e=>e.code==="42501");
 await assert.rejects(runtime.query(query,args(target)),e=>e.code==="42501");
 await assert.rejects(executor.query(query,args(target)),e=>e.code==="42501");
 await assert.rejects(reader.query("SELECT fmr_membership.transition_lifecycle($1,$2,$3,$4,$5,$6,$7)",[admin.sid,admin.user,A,target.id,"reactivate","3",randomUUID()]),e=>e.code==="42501");
 await assert.rejects(reader.query(query,args(target)),e=>e.code==="25000");
 console.log("ADM05A_AUDIT_PRIVILEGE_BOUNDARY_VERIFIED");
});
test("ADM05A audit pages preserve immutable attribution, logical order and exact bigint identities",async()=>{
 const before=await snapshot(),page1=await read(target,admin,"-1",2),page2=await read(target,admin,page1.nextCursor,2);
 assert.equal(page1.ok,true);assert.equal(page1.organizationId,A);assert.equal(page1.targetMembershipId,target.id);
 assert.equal(page1.nextCursor,"1");assert.equal(page2.nextCursor,null);
 const events=[...page1.events,...page2.events];
 assert.deepEqual(events.map(e=>[e.cursor,e.source,e.actorMembershipId,e.action,e.previousStatus,e.nextStatus,e.previousRole,e.nextRole,e.revokedSessions]),[
  ["0","decision",admin.id,"approve","pending","approved",null,"Driver",null],
  ["1","lifecycle",other.id,"deactivate","approved","deactivated","Driver","Driver","1"],
  ["2","lifecycle",admin.id,"reactivate","deactivated","approved","Driver","Driver","0"],
  ["3","lifecycle",other.id,"deactivate","approved","deactivated","Driver","Driver","0"]]);
 const times=await rows("SELECT 0::bigint AS cursor,to_char(decided_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS time FROM fmr_membership.decisions WHERE organization_id=$1 AND target_membership_id=$2 UNION ALL SELECT version,to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') FROM fmr_membership.lifecycle_events WHERE organization_id=$1 AND target_membership_id=$2 ORDER BY cursor",[A,target.id]);
 assert.deepEqual(events.map(e=>[e.cursor,e.occurredAt]),times.map(e=>[e.cursor,e.time]));
 assert.ok(events.every(e=>Object.keys(e).length===10));
 assert.deepEqual((await read(target,other)).events,events);
 assert.deepEqual(await read(target,admin,"3"),{ok:true,organizationId:A,targetMembershipId:target.id,events:[],nextCursor:null});
 assert.deepEqual(await read(empty),{ok:true,organizationId:A,targetMembershipId:empty.id,events:[],nextCursor:null});
 const r=await read(rejected);assert.equal(r.events.length,1);assert.equal(r.events[0].action,"reject");assert.equal(r.events[0].nextRole,null);
 const peerPage=await read(shared,peer);assert.equal(peerPage.events.length,1);assert.equal(peerPage.events[0].actorMembershipId,peer.id);
 assert.deepEqual(await snapshot(),before);
 console.log("ADM05A_AUDIT_PAGINATION_AND_INTEGRITY_VERIFIED");
});
test("ADM05A live administrator authority, invalid input and cross-tenant concealment",async()=>{
 const before=await snapshot();
 deny(await read(target,driver),"AUDIT_ACCESS_DENIED");
 deny(await read(target,peer),"AUDIT_NOT_FOUND");deny(await read(shared,admin),"AUDIT_NOT_FOUND");
 deny(await read({id:"9223372036854775807"}),"AUDIT_NOT_FOUND");
 deny(await read(target,{...admin,user:other.user}),"AUDIT_ACCESS_DENIED");
 deny(await read(target,{...admin,org:B}),"AUDIT_ACCESS_DENIED");
 deny(await read(target,{...admin,sid:randomUUID()}),"AUDIT_ACCESS_DENIED");
 for(const [cursor,limit] of [["-2",50],["0",0],["0",101],[null,50],["0",null]])deny(await read(target,admin,cursor,limit),"INVALID_AUDIT_QUERY");
 assert.deepEqual(await snapshot(),before);
 for(const options of [{revoked:true},{expiry:"-1 second"},{idle:"11 minutes"}]){
  const invalid={...admin,sid:await session(admin,options)};deny(await read(target,invalid),"AUDIT_ACCESS_DENIED");
 }
 const preRead=await snapshot();
 const c=await reader.connect();try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await assert.rejects(c.query(query,args(target)),e=>e.code==="25000");
 }finally{await c.query("ROLLBACK");c.release();}
 assert.deepEqual(await snapshot(),preRead);
 // Synthetic actor authority changes must not grant history access or mutate audit.
 for(const [update,restore,values] of [
  ["UPDATE public.organization_memberships SET status='deactivated' WHERE organization_id=$1 AND membership_id=$2","UPDATE public.organization_memberships SET status='approved' WHERE organization_id=$1 AND membership_id=$2",[A,other.id]],
  ["UPDATE public.users SET status='deactivated' WHERE id=$1","UPDATE public.users SET status='approved' WHERE id=$1",[other.user]],
  ["UPDATE public.organizations SET status='suspended' WHERE organization_id=$1","UPDATE public.organizations SET status='active' WHERE organization_id=$1",[A]]
 ]){
  await owner.query(update,values);
  try{const deniedBefore=await snapshot();deny(await read(target,other),"AUDIT_ACCESS_DENIED");assert.deepEqual(await snapshot(),deniedBefore);}
  finally{await owner.query(restore,values);}
 }
 assert.equal((await read(target,other)).ok,true);
 console.log("ADM05A_AUDIT_AUTHORITY_DENIALS_VERIFIED");
});
test("ADM05A authorization is rechecked after blocking read and committed session revocation",async()=>{
 const blocker=await owner.connect(),c=await reader.connect();let pending,revoked=false;
 try{
  await blocker.query("BEGIN");await blocker.query("LOCK TABLE fmr_membership.lifecycle_events IN ACCESS EXCLUSIVE MODE");
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");await c.query("SET LOCAL statement_timeout='15s'");
  const pid=(await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const lockPid=(await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  pending=c.query(query,args(target,race));pending.catch(()=>{});
  let observed=false;
  for(let i=0;i<100;i++){
   const [{blocked}]=await rows("SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked",[pid,lockPid]);
   if(blocked){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.equal(observed,true,"audit read did not block");
  await blocker.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[race.sid]);await blocker.query("COMMIT");revoked=true;
  deny((await pending).rows[0].result,"AUDIT_ACCESS_DENIED");
  await c.query("COMMIT");
  deny(await read(target,race),"AUDIT_ACCESS_DENIED");
 }finally{
  if(!revoked)await blocker.query("ROLLBACK");
  if(pending)await pending.catch(()=>{});
  await c.query("ROLLBACK");c.release();blocker.release();
 }
 console.log("ADM05A_AUDIT_REVOCATION_RECHECK_VERIFIED");
});

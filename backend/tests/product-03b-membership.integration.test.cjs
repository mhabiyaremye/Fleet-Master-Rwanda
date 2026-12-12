"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes,randomUUID}=require("node:crypto");
const {readFileSync}=require("node:fs");
const path=require("node:path");
const {Pool}=require("pg");
const jwt=require("jsonwebtoken");
const {audience,issuer}=require("../src/middleware/tenant-authentication.js");
const {decide}=require("./support/product-03b-decision.cjs");
const db="fleet_master_product03b_test";
if(process.env.CI!=="true"||process.env.RUN_PRODUCT03B_INTEGRATION!=="1"||process.env.DATABASE_URL||
 process.env.db_host!=="127.0.0.1"||(process.env.DB_HOST??process.env.db_host)!=="127.0.0.1"||
 process.env.DB_NAME!==db||process.env.db_name!==db||process.env.db_user!=="fleet_master_ci"||
 process.env.db_password!=="ci_only_app_password"||!/^\d+$/.test(process.env.db_port??""))throw Error("PRODUCT-03B disposable CI only");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:db,connectionTimeoutMillis:5000};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const fixture=new Pool({...config,user:"fmr_product03b_fixture",password:"ci_only_product03b_fixture",max:1,application_name:"product03b-a"});
const rival=new Pool({...config,user:"fmr_product03b_fixture",password:"ci_only_product03b_fixture",max:1,application_name:"product03b-b"});
const secret=randomBytes(48).toString("hex");
const ids={admin:randomUUID(),other:randomUUID(),peer:randomUUID(),driver:randomUUID(),revoked:randomUUID(),expired:randomUUID(),idle:randomUUID(),opaque:randomUUID(),suspended:randomUUID(),badAccount:randomUUID()};
const token=(id,userId,organizationId="1",key=secret,exp=Math.floor(Date.now()/1000)+3600)=>jwt.sign({sid:id,userId,organizationId,exp},key,{algorithm:"HS256",audience,issuer});
const admin=()=>token(ids.admin,1), other=()=>token(ids.other,2);
const approve={action:"approve",role:"Driver"},reject={action:"reject"};
const run=(id,body=approve,t=admin(),pool=fixture)=>decide(pool,secret,t,id,body);
const rows=async(q,p=[])=> (await owner.query(q,p)).rows;
const get=async(id,org="1")=>(await rows("SELECT status,role,employee_id FROM product03b.memberships WHERE organization_id=$1 AND membership_id=$2",[org,id]))[0];
const audit=async(id,org="1")=>rows("SELECT organization_id::text,target_membership_id::text,actor_membership_id::text,action,previous_status,next_status,previous_role,next_role,decided_at FROM product03b.decisions WHERE organization_id=$1 AND target_membership_id=$2",[org,id]);
const denied=(value,code)=>assert.deepEqual(value,{ok:false,code});
let installed=false;
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db,login:"fleet_master_ci"});
 assert.equal((await rows("SELECT to_regclass('public.organization_memberships') IS NULL AS scratch"))[0].scratch,true);
 assert.deepEqual((await fixture.query("SELECT current_database() AS db,session_user AS login")).rows[0],{db,login:"fmr_product03b_fixture"});
 await owner.query(readFileSync(path.join(__dirname,"../database/test-fixtures/product-03b-membership.sql"),"utf8"));installed=true;
 await owner.query(`INSERT INTO product03b.organizations(organization_id,status) VALUES(1,'active'),(2,'active'),(3,'suspended');
 INSERT INTO product03b.users(user_id,status) VALUES(1,'approved'),(2,'approved'),(3,'approved'),(4,'approved'),(5,'approved'),(6,'approved'),(7,'approved'),(8,'approved'),(9,'approved'),(10,'deactivated'),(11,'approved'),(12,'approved'),(13,'approved'),(14,'approved'),(15,'deactivated'),(16,'approved');
 INSERT INTO product03b.memberships(organization_id,membership_id,user_id,employee_id,role,status) VALUES
 (1,1,1,'A','admin','approved'),(1,2,2,'B','admin','approved'),(2,1,3,'P','admin','approved'),
 (1,3,4,'D','Driver','approved'),(1,10,5,'E10',NULL,'pending'),(2,10,5,'E10','Driver','approved'),
 (1,11,6,'E11','Finance Manager','pending'),(1,12,7,'E12',NULL,'pending'),
 (1,13,8,'E13',NULL,'pending'),(2,14,9,'E14',NULL,'pending'),
 (1,15,10,'E15',NULL,'pending'),(1,16,11,NULL,NULL,'pending'),
 (1,17,12,'E17','admin','pending'),(1,18,13,'E18','Driver','deactivated'),
 (3,1,14,'S','admin','approved'),(1,19,15,'BAD','admin','approved'),(1,20,16,'E20',NULL,'pending');`);
 for(const [key,uid,org,mid,kind,expiry,activity,revoked] of [
 ["admin",1,1,1,"legacy_jwt","1 hour","0 seconds",false],["other",2,1,2,"legacy_jwt","1 hour","0 seconds",false],
 ["peer",3,2,1,"legacy_jwt","1 hour","0 seconds",false],["driver",4,1,3,"legacy_jwt","1 hour","0 seconds",false],
 ["revoked",1,1,1,"legacy_jwt","1 hour","0 seconds",true],["expired",1,1,1,"legacy_jwt","-1 second","0 seconds",false],
 ["idle",1,1,1,"legacy_jwt","1 hour","-11 minutes",false],["opaque",1,1,1,"opaque_v1","1 hour","0 seconds",false],
 ["suspended",14,3,1,"legacy_jwt","1 hour","0 seconds",false],["badAccount",15,1,19,"legacy_jwt","1 hour","0 seconds",false]]){
  await owner.query("INSERT INTO product03b.sessions(id,user_id,organization_id,membership_id,credential_kind,expires_at,last_activity_at,revoked_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+$6::interval,clock_timestamp()+$7::interval,CASE WHEN $8 THEN clock_timestamp() ELSE NULL END)",[ids[key],uid,org,mid,kind,expiry,activity,revoked]);
 }
});
after(async()=>{try{await Promise.all([fixture.end(),rival.end()]);if(installed)await owner.query("DROP SCHEMA product03b CASCADE");}finally{await owner.end();}});
test("PRODUCT03B restricted fixture login cannot alter global status, session authority or audit history",async()=>{
 const forbidden=["UPDATE product03b.users SET status='approved' WHERE user_id=10","UPDATE product03b.sessions SET revoked_at=NULL WHERE revoked_at IS NOT NULL","UPDATE product03b.decisions SET action='reject'","DELETE FROM product03b.decisions","INSERT INTO product03b.memberships(organization_id,membership_id,user_id) VALUES(1,99,16)","UPDATE product03b.memberships SET employee_id='forged' WHERE membership_id=10","CREATE TABLE product03b.forbidden(id int)"];
 for(const q of forbidden)await assert.rejects(fixture.query(q),e=>e.code==="42501");
 const roles=await rows("SELECT role,has_schema_privilege(role,'product03b','USAGE') AS access FROM unnest(ARRAY['fleet_master_runtime','fleet_master_operations','fleet_master_operations_read']) AS roles(role)");
 assert.equal(roles.length,3);assert.ok(roles.every(x=>x.access===false));
});
test("PRODUCT03B approval persists exact scoped transition and server audit across connections",async()=>{
 const users=await rows("SELECT * FROM product03b.users ORDER BY user_id"),sessions=await rows("SELECT * FROM product03b.sessions ORDER BY id"),peer=await get("10","2");
 const result=await run("10");assert.equal(result.ok,true);
 assert.deepEqual(await get("10"),{status:"approved",role:"Driver",employee_id:"E10"});
 const a=await audit("10");assert.equal(a.length,1);assert.deepEqual({...a[0],decided_at:a[0].decided_at.toISOString()},{organization_id:"1",target_membership_id:"10",actor_membership_id:"1",action:"approve",previous_status:"pending",next_status:"approved",previous_role:null,next_role:"Driver",decided_at:result.decidedAt});
 assert.deepEqual(await get("10","2"),peer);assert.deepEqual(await audit("10","2"),[]);
 assert.deepEqual(await rows("SELECT * FROM product03b.users ORDER BY user_id"),users);assert.deepEqual(await rows("SELECT * FROM product03b.sessions ORDER BY id"),sessions);
 denied(await run("10",reject),"MEMBERSHIP_STATE_CONFLICT");assert.equal((await audit("10")).length,1);
});
test("PRODUCT03B rejection preserves role and identity; no global mutation",async()=>{
 assert.equal((await run("11",reject)).ok,true);
 assert.deepEqual(await get("11"),{status:"rejected",role:"Finance Manager",employee_id:"E11"});
 const [a]=await audit("11");assert.equal(a.action,"reject");assert.equal(a.previous_role,"Finance Manager");assert.equal(a.next_role,"Finance Manager");assert.equal(a.next_status,"rejected");
 assert.equal((await rows("SELECT status FROM product03b.users WHERE user_id=6"))[0].status,"approved");
 denied(await run("11"),"MEMBERSHIP_STATE_CONFLICT");
});
test("PRODUCT03B denies invalid and stale authority including wrong kind and scope",async()=>{
 for(const t of [null,"invalid",token(ids.admin,1,"1","wrong"),token(ids.admin,1,"1",secret,1),token(ids.admin,2),token(ids.admin,1,"2"),token(randomUUID(),1),token(ids.driver,4),token(ids.revoked,1),token(ids.expired,1),token(ids.idle,1),token(ids.opaque,1),token(ids.suspended,14,"3"),token(ids.badAccount,15)])denied(await run("20",approve,t),"MEMBERSHIP_ACCESS_DENIED");
 assert.deepEqual(await get("20"),{status:"pending",role:null,employee_id:"E20"});assert.deepEqual(await audit("20"),[]);
});
test("PRODUCT03B foreign missing self admin nonpending and malformed requests fail closed",async()=>{
 for(const id of ["14","999"])denied(await run(id),"MEMBERSHIP_NOT_FOUND");
 denied(await run("20",approve,token(ids.peer,3,"2")),"MEMBERSHIP_NOT_FOUND");
 for(const id of ["1","2","17"])denied(await run(id),"MEMBERSHIP_ACCESS_DENIED");
 for(const id of ["15","16","18"])denied(await run(id),"MEMBERSHIP_STATE_CONFLICT");
 for(const id of [1,"01","9223372036854775808"])denied(await run(id),"INVALID_MEMBERSHIP_DECISION");
 for(const body of [{action:"approve",role:"admin"},{action:"reject",organizationId:"2"},{action:"reject",status:"approved"}])denied(await run("20",body),"INVALID_MEMBERSHIP_DECISION");
 assert.deepEqual(await audit("20"),[]);assert.equal((await get("14","2")).status,"pending");
});
test("PRODUCT03B concurrent decisions on same target serialize on real PostgreSQL row locks", {timeout:15000},async()=>{
 const blocker=await owner.connect();let a,b;
 try{
  await blocker.query("BEGIN");
  await blocker.query("SELECT 1 FROM product03b.memberships WHERE organization_id=1 AND membership_id=12 FOR UPDATE");
  const [{pid:pa}]= (await fixture.query("SELECT pg_backend_pid() AS pid")).rows;
  const [{pid:pb}]= (await rival.query("SELECT pg_backend_pid() AS pid")).rows;
  assert.notEqual(pa,pb);
  a=run("12",approve,admin(),fixture);b=run("12",reject,other(),rival);
  // Observe both independent backends waiting; no timing-only assertion.
  let blocked=false;for(let i=0;i<80;i++){const [v]=await rows("SELECT cardinality(pg_blocking_pids($1))>0 AND cardinality(pg_blocking_pids($2))>0 AS blocked",[pa,pb]);if(v.blocked){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}
  assert.equal(blocked,true);
  await blocker.query("COMMIT");
  const outcomes=await Promise.all([a,b]);assert.equal(outcomes.filter(x=>x.ok).length,1);assert.equal(outcomes.filter(x=>!x.ok&&x.code==="MEMBERSHIP_STATE_CONFLICT").length,1);
  const winner=outcomes.find(x=>x.ok),[record]=await audit("12");assert.equal((await audit("12")).length,1);assert.equal(record.action,winner.proposal.action);assert.equal(record.actor_membership_id,winner.proposal.actorMembershipId);assert.equal((await get("12")).status,winner.proposal.nextStatus);
 }finally{try{await blocker.query("ROLLBACK");}finally{blocker.release();if(a||b)await Promise.allSettled([a,b].filter(Boolean));}}
});
test("PRODUCT03B real audit constraint failure rolls back the membership update",async()=>{
 const before=await get("13");
 await owner.query("ALTER TABLE product03b.decisions ADD CONSTRAINT synthetic_audit_failure CHECK(target_membership_id<>13)");
 try{await assert.rejects(run("13"),e=>e.code==="23514"&&e.constraint==="synthetic_audit_failure");assert.deepEqual(await get("13"),before);assert.deepEqual(await audit("13"),[]);}
 finally{await owner.query("ALTER TABLE product03b.decisions DROP CONSTRAINT synthetic_audit_failure");}
 assert.equal((await run("13",reject)).ok,true);assert.equal((await audit("13")).length,1);
});
test("PRODUCT03B expired JWT or revoked actor cannot repeat committed decisions; audit stays intact",async()=>{
 denied(await run("10",reject,token(ids.revoked,1)),"MEMBERSHIP_ACCESS_DENIED");
 denied(await run("11",approve,token(ids.admin,1,"1",secret,1)),"MEMBERSHIP_ACCESS_DENIED");
 assert.equal((await audit("10")).length,1);assert.equal((await audit("11")).length,1);
 console.log("PRODUCT03B_ATOMIC_MEMBERSHIP_AUDIT_VERIFIED");
});

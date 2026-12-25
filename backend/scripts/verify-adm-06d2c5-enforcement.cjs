"use strict";
// Candidate exercises actual application primitives against only the verified CI container.
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { randomUUID, randomBytes,createHash,X509Certificate } = require("node:crypto");
const { execFileSync,spawn } = require("node:child_process");
const {mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join,resolve}=require("node:path");
const https=require("node:https");

const env = process.env;
const port = Number(env.C5_TEST_PORT);
const container = env.POSTGRES_CONTAINER_ID;
if (env.CI !== "true" || env.RUN_ADM06D2C5_INTEGRATION !== "1" ||
    env.NODE_ENV === "production" || env.DATABASE_URL ||
    !/^[a-f0-9]{12,64}$/.test(container ?? "") ||
    !/^\d+$/.test(env.C5_TEST_PORT ?? "") || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw Error("Disposable C5 enforcement witness only");
}
const mapped = execFileSync("docker", ["port", container, "5432/tcp"], {encoding:"utf8", timeout:10000}).trim().split(/\r?\n/);
assert.ok(mapped.length && mapped.every(x => x.endsWith(":" + port)), "Wrong disposable port");
const systemId = execFileSync("docker", ["exec", container, "psql", "-X", "-qAt", "-U", "postgres", "-d",
  "fleet_master_assignment_test", "-v", "ON_ERROR_STOP=1", "-c", "SELECT system_identifier::text FROM pg_control_system()"],
  {encoding:"utf8", timeout:10000}).trim();
const pool = new Pool({host:"127.0.0.1", port, database:"fleet_master_assignment_test", user:"postgres",
  password:"ci_only_bootstrap_password", ssl:false, max:5, connectionTimeoutMillis:3000, query_timeout:17000});

Object.assign(env,{FMR_C5_ENFORCEMENT:"1",TENANT_ONLY_MODE:"true",DB_HOST:"127.0.0.1",db_host:"127.0.0.1",
  DB_NAME:"fleet_master_assignment_test",db_name:"fleet_master_assignment_test",DB_PORT:String(port),db_port:String(port),
  DB_USER:"fleet_master_c5_runtime_ci",db_user:"fleet_master_c5_runtime_ci",
  DB_PASSWORD:"ci_only_c5_runtime_password",db_password:"ci_only_c5_runtime_password",DB_SSL_MODE:"disable"});
const runtime=require("../src/config/database.js");
const {candidateEnabled}=require("../src/config/privileged-mfa-candidate.js");
const {issueOpaqueSession,readOpaqueSession,revokeOpaqueSession}=require("../src/modules/auth/opaque-session.repository.js");
const {generateSessionCredential,digestSessionCredential}=require("../src/modules/auth/session-credential.js");
const {deriveCsrfToken}=require("../src/modules/auth/session-csrf.js");
const {createOpaqueProtectedRequest}=require("../src/middleware/opaque-protected-request.js");
const {withOpaqueTenantTransaction}=require("../src/middleware/opaque-tenant-transaction.js");
const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
const {login}=require("../src/modules/auth/auth.service.js");
const {tenantLogin}=require("../src/modules/auth/tenant-login.service.js");
const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
const {verifyTenantToken}=require("../src/middleware/tenant-authentication.js");
const {resolveOrganizationContext}=require("../src/middleware/organization-context.js");
const {authenticateUser,authorizeRoles}=require("../src/middleware/authentication.js");
const jwt=require("jsonwebtoken");
const roles=["admin","Fleet Manager","Finance Manager","Driver"];
const origin="https://fleet.example.test",csrfKey=randomBytes(32);
async function one(client,sql,values=[]){
  const r=await client.query(sql,values);assert.equal(r.rowCount,1);return r.rows[0];
}
async function seed(role,assured=false,existingOrganization=null){
  const c=await pool.connect();
  try{
    await c.query("BEGIN");
    const f={role,sid:randomUUID(),version:randomUUID(),credential:generateSessionCredential(),
      op:randomUUID(),claim:randomBytes(32),challenge:randomBytes(32),cred:randomBytes(32),
      email:randomUUID()+"@example.invalid",hash:"inert-c5-"+randomUUID()};
    f.digest=digestSessionCredential(f.credential);
    f.uid=(await one(c,"INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[f.email,f.hash])).id;
    f.org=existingOrganization??(await one(c,"INSERT INTO public.organizations(display_name,slug,status) VALUES('C5 candidate witness',$1,'active') RETURNING organization_id",[randomUUID()])).organization_id;
    f.member=(await one(c,"INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,$3,'approved',$4) RETURNING membership_id",[f.org,f.uid,role,randomUUID()])).membership_id;
    if(assured){
      f.key=(await one(c,"INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,decode(repeat('42',91),'hex'),1) RETURNING sha256(public_key) AS key_digest",[f.uid,f.cred])).key_digest;
      await c.query("WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS t) INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,created_at,expires_at,claimed_at,claim_digest) "+
        "SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,fmr_mfa.enrollment_generations($4,$6,$5),t-interval '1 second',t+interval '119 seconds',t-interval '500 milliseconds',$10 FROM tick",
        [f.op,randomBytes(32),f.challenge,f.uid,f.org,f.member,role,f.cred,f.key,f.claim]);
      await c.query("SET SESSION AUTHORIZATION fleet_master_preauth_final_ci");
      assert.equal((await one(c,"SELECT fmr_mfa.finalize_preauth($1,$2,$3,$4,$5,1,2,$6,$7,$8) AS accepted",
        [f.op,f.claim,f.challenge,f.cred,f.key,f.sid,f.version,f.digest])).accepted,true);
      await c.query("RESET SESSION AUTHORIZATION");
    }
    await c.query("COMMIT");return f;
  }finally{await c.query("ROLLBACK").catch(()=>{});c.release(true);}
}
const issue=(f,extra={})=>issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:f.uid,verifiedPasswordHash:f.hash,organizationId:f.org,...extra});
const read=(credential,extra={})=>readOpaqueSession(runtime,{mode:"tenant",credential,...extra});
const insert="WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS t) INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at) SELECT $1,$2,$3,$4,'opaque_v1',$5,$6,t,t,t+interval '8 hours' FROM tick";
async function preflight(credential,version,{method="POST",csrf=true,allowed=roles,mode="tenant"}={}){
  const headers={cookie:"__Host-fmr_session="+credential,"x-fmr-session-version":version};
  if(method!=="GET")Object.assign(headers,{origin,"x-fmr-request":"1","x-fmr-csrf":csrf?deriveCsrfToken(credential,csrfKey):"invalid"});
  const req={headers,rawHeaders:Object.entries(headers).flat(),secure:true,method};
  const res={code:0,set(){return this;},status(code){this.code=code;return this;},json(){return this;},end(){return this;}};
  let next=false;
  await createOpaqueProtectedRequest({pool:runtime,mode,expectedOrigin:origin,csrfKey})(allowed)(req,res,()=>{next=true;});
  return {next,code:res.code,access:req.opaqueAccess};
}
const business=(access,work,effect="write")=>withOpaqueTenantTransaction(runtime,access,{allowedRoles:roles,touch:effect==="write",effect},work);
const vehicle=async org=>(await one(pool,"INSERT INTO public.vehicles(plate_number,make,model,year,organization_id) VALUES($1,'Synthetic','Test',2022,$2) RETURNING vehicle_id",["C"+randomBytes(5).toString("hex"),org])).vehicle_id;
// The actual tenant router serves real loopback TLS requests. The credential
// is still C4 synthetic evidence, not a genuine browser assertion.
async function verifyMountedVehicleRoutes(){
 const express=require("express");
 const router=require("../src/modules/tenant/tenant.routes.js");
 const service=require("../src/modules/vehicles/tenant-vehicle.service.js");
 const app=express();
 app.disable("x-powered-by");
 app.use(express.json({limit:"16kb"}));
 const dir=mkdtempSync(join(tmpdir(),"fmr-c5-http-"));
 let server;
 try{
  const keyPath=join(dir,"key.pem"),certPath=join(dir,"cert.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=127.0.0.1",
    "-addext","subjectAltName=IP:127.0.0.1","-keyout",keyPath,"-out",certPath],{stdio:"ignore",timeout:10000});
  const cert=readFileSync(certPath);
  app.use("/api/tenant",router);
  server=https.createServer({key:readFileSync(keyPath),cert},app);
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const base="https://127.0.0.1:"+server.address().port;
  function http(path,{method="GET",fixture,body,raw,headers={}}={}){
   const reqHeaders={...(fixture?{cookie:"__Host-fmr_session="+fixture.credential,"x-fmr-session-version":fixture.version}:{}),
    ...(["POST","PUT"].includes(method)?{"content-type":"application/json",origin:base,"x-fmr-request":"1",
      ...(fixture?{"x-fmr-csrf":deriveCsrfToken(fixture.credential,csrfKey)}:{})}:{}),...headers};
   return new Promise((resolve,reject)=>{
    const req=https.request(base+"/api/tenant"+path,{method,headers:reqHeaders,ca:cert,timeout:20000},res=>{
     const chunks=[];res.on("data",chunk=>chunks.push(chunk));
     res.on("end",()=>{try{
      const data=Buffer.concat(chunks),binary=["application/pdf","image/jpeg","image/png"].includes(res.headers["content-type"]);
      resolve({status:res.statusCode,body:binary?data:JSON.parse(data.toString("utf8")),cache:res.headers["cache-control"],headers:res.headers});
     }catch(e){reject(e);}});
     res.on("error",reject);
    });
    req.on("error",reject);req.on("timeout",()=>req.destroy(Error("C5 HTTP timeout")));
    req.end(raw??(body===undefined?undefined:JSON.stringify(body)));
   });
  }
  const f=await seed("Fleet Manager",true),other=await seed("Fleet Manager",true);
  const admin=await seed("admin",true),driver=await seed("Driver");
  const driverIssued=await issue(driver);assert.ok(driverIssued);
  const ownId=await vehicle(f.org),foreignId=await vehicle(other.org);
  assert.equal((await http("/vehicles",{fixture:f})).status,503);
  app.locals.c5OpaqueAuth=Object.freeze({expectedOrigin:base,csrfKey});
  const listing=await http("/vehicles",{fixture:f});
  assert.equal(listing.status,200);assert.equal(listing.cache,"no-store");
  assert.deepEqual(listing.body.vehicles.map(row=>row.vehicle_id),[ownId]);
  const own=await http("/vehicles/"+ownId,{fixture:f});
  assert.equal(own.status,200);assert.equal(own.body.vehicle.vehicle_id,ownId);
  assert.equal((await http("/vehicles/"+foreignId,{fixture:f})).status,404);
  assert.equal((await http("/vehicles")).status,401);
  assert.equal((await http("/vehicles",{fixture:f,headers:{"x-fmr-session-version":randomUUID()}})).status,409);
  assert.equal((await http("/vehicles",{fixture:f,headers:{authorization:"Bearer synthetic"}})).status,403);
  assert.equal((await http("/vehicles",{fixture:admin})).status,403);
  assert.equal((await http("/vehicles",{fixture:{credential:driverIssued.credential,version:driverIssued.session.sessionVersion}})).status,403);
  await pool.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[driver.member]);
  assert.equal((await http("/vehicles",{fixture:{credential:driverIssued.credential,version:driverIssued.session.sessionVersion}})).status,401);
  // Actual mounted directory and operational reads: fixed role sets, explicit
  // tenant scope, safe projections, and typed NOT_FOUND after confirmed rollback.
  const finance=await seed("Finance Manager",true),recipient=await seed("Driver");
  const recipientId=(await one(pool,"INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'Driver','approved',$3) RETURNING membership_id",[f.org,recipient.uid,randomUUID()])).membership_id;
  await pool.query("UPDATE public.users SET employee_id=$2 WHERE id=$1",[recipient.uid,"C5D"+randomBytes(5).toString("hex")]);
  const recipientSession=await issue(recipient,{organizationId:f.org});assert.ok(recipientSession);
  const d={credential:recipientSession.credential,version:recipientSession.session.sessionVersion};
  const directory=await http("/employees",{fixture:admin});
  assert.equal(directory.status,200);
  assert.deepEqual(directory.body.employees.map(row=>row.membership_id),[admin.member]);
  const summary=await http("/employees/summary",{fixture:admin});
  assert.equal(summary.status,200);assert.equal(summary.body.summary.total,"1");
  const employee=await http("/employees/"+admin.member,{fixture:admin});
  assert.equal(employee.status,200);assert.equal(employee.body.employee.membership_id,admin.member);
  assert.equal(employee.body.membershipDecisionEnabled,undefined);
  assert.equal(employee.body.membershipLifecycleEnabled,undefined);
  assert.equal(employee.body.employeeHistoryEnabled,undefined);
  assert.equal((await http("/employees/"+recipientId,{fixture:admin})).status,404);
  assert.equal((await http("/employees",{fixture:f})).status,403);
  assert.equal((await http("/employees/summary",{fixture:d})).status,403);
  assert.equal((await http("/employees?limit=101",{fixture:admin})).status,400);
  const driverList=await http("/drivers",{fixture:f});
  assert.equal(driverList.status,200);assert.deepEqual(driverList.body.employees.map(row=>row.membership_id),[recipientId]);
  assert.equal((await http("/drivers",{fixture:finance})).status,403);
  for(const fixture of [f,d,finance]){
   const tripList=await http("/trips",{fixture});assert.equal(tripList.status,200);assert.deepEqual(tripList.body.trips,[]);
   assert.equal((await http("/trips/9223372036854775807",{fixture})).status,404);
   assert.equal((await http("/trips/9223372036854775807/expenses",{fixture})).status,404);
  }
  assert.equal((await http("/trips",{fixture:admin})).status,403);
  const maint=await http("/vehicles/"+ownId+"/maintenance",{fixture:f});
  assert.equal(maint.status,200);assert.deepEqual(maint.body.records,[]);
  assert.equal((await http("/vehicles/"+foreignId+"/maintenance",{fixture:f})).status,404);
  for(const fixture of [f,finance]){
   for(const [path,key] of [["/maintenance/budgets","requests"],["/maintenance/reconciliations","reconciliations"],["/fuel-budgets","proposals"]]){
    const list=await http(path,{fixture});assert.equal(list.status,200);assert.deepEqual(list.body[key],[]);
   }
   assert.equal((await http("/fuel-budgets/2147483647",{fixture})).status,404);
  }
  assert.equal((await http("/fuel-budgets",{fixture:d})).status,403);
  const contacts=await http("/message-contacts",{fixture:f});
  assert.equal(contacts.status,200);assert.deepEqual(contacts.body.contacts.map(row=>row.membership_id),[recipientId]);
  assert.equal((await http("/messages",{fixture:admin})).status,403);
  const messageBody={recipient_membership_id:recipientId,client_request_id:randomUUID(),subject:"Synthetic C5",body:"Disposable message"};
  assert.equal((await http("/messages",{fixture:f,method:"POST",body:messageBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.tenant_messages WHERE client_request_id=$1",[messageBody.client_request_id])).n,0);
  const sent=await http("/messages",{fixture:f,method:"POST",body:messageBody});
  assert.equal(sent.status,201);const messageId=sent.body.message.message_id;
  assert.equal((await one(pool,"SELECT organization_id::text AS org FROM public.tenant_messages WHERE message_id=$1",[messageId])).org,f.org);
  const repeat=await http("/messages",{fixture:f,method:"POST",body:messageBody});
  assert.equal(repeat.status,201);assert.equal(repeat.body.message.message_id,messageId);
  assert.equal((await http("/messages",{fixture:f,method:"POST",body:{...messageBody,subject:"Conflicting content"}})).status,409);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.tenant_messages WHERE client_request_id=$1",[messageBody.client_request_id])).n,1);
  const inbox=await http("/messages",{fixture:d});assert.equal(inbox.status,200);assert.deepEqual(inbox.body.messages.map(row=>row.message_id),[messageId]);
  const foreignInbox=await http("/messages",{fixture:other});assert.equal(foreignInbox.status,200);assert.deepEqual(foreignInbox.body.messages,[]);
  assert.equal((await http("/messages/"+messageId+"/read",{fixture:other,method:"POST"})).status,404);
  assert.equal((await http("/messages/"+messageId+"/read",{fixture:f,method:"POST"})).status,404);
  assert.equal((await http("/messages/"+messageId+"/read",{fixture:d,method:"POST",headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await one(pool,"SELECT read_at FROM public.tenant_messages WHERE message_id=$1",[messageId])).read_at,null);
  assert.equal((await http("/messages/"+messageId+"/read",{fixture:d,method:"POST"})).status,200);
  assert.ok((await one(pool,"SELECT read_at FROM public.tenant_messages WHERE message_id=$1",[messageId])).read_at);
  assert.equal((await http("/messages?box=sent",{fixture:f})).body.messages[0].message_id,messageId);
  // Unconverted paths (including the write-on-GET document download and the
  // locking financial balance GET) cannot fall through to legacy consumers.
  for(const path of ["/invitations","/employees/"+admin.member+"/history/audit","/documents/vehicle/"+ownId,"/documents/vehicle/"+ownId+"/1/file"]){
   assert.equal((await http(path,{fixture:f})).status,403);
  }
  assert.equal((await http("/trips/1/expenses/1/settlement",{fixture:f,method:"POST",body:{}})).status,403);
  assert.equal((await http("/employees/"+admin.member+"/decision",{fixture:admin,method:"POST",body:{}})).status,403);
  console.log("ADM06D2C5_MOUNTED_DIRECTORY_OPERATIONS_BOUNDARY_VERIFIED");
  // The same candidate authorization is now exercised across actual
  // assignment, trip, safety and financial mutations. Use independent
  // actors in the same disposable organization and a second foreign tenant.
  const financeSame=await seed("Finance Manager",true,f.org);
  const expectHttp=async(path,options,status=200)=>{const response=await http(path,options);assert.equal(response.status,status,`${options.method??"GET"} ${path}: ${response.body?.code??"unexpected response"}`);return response.body;};
  const assignmentPath="/vehicles/"+ownId+"/assignment";
  assert.equal((await http(assignmentPath,{fixture:f,method:"POST",body:{membershipId:recipientId},headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await http(assignmentPath,{fixture:d,method:"POST",body:{membershipId:recipientId}})).status,403);
  assert.equal((await http("/vehicles/"+foreignId+"/assignment",{fixture:f,method:"POST",body:{membershipId:recipientId}})).status,404);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.vehicle_assignment_history WHERE vehicle_id=$1",[ownId])).n,0);
  const assigned=await http(assignmentPath,{fixture:f,method:"POST",body:{membershipId:recipientId}});
  assert.equal(assigned.status,201);const assignment=assigned.body.assignment;
  assert.equal(assignment.assigned_membership_id,recipientId);
  assert.equal((await http(assignmentPath,{fixture:f,method:"POST",body:{membershipId:recipientId}})).status,409);
  const today=(await one(pool,"SELECT to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS today")).today;
  const tripBody={vehicle_id:ownId,driver_membership_id:recipientId,assignment_id:assignment.assignment_id,
    departure_date:today,return_date:today,estimated_budget:"1000.00",purpose:"Synthetic C5 journey",origin:"Kigali",destination:"Kigali"};
  assert.equal((await http("/trips",{fixture:d,method:"POST",body:tripBody})).status,403);
  const planned=await http("/trips",{fixture:f,method:"POST",body:tripBody});
  assert.equal(planned.status,201);const tripId=planned.body.trip.trip_id,tripPath="/trips/"+tripId;
  assert.equal((await http("/trips",{fixture:f,method:"POST",body:tripBody})).status,409);
  assert.equal((await http(tripPath,{fixture:other})).status,404);
  assert.equal((await http(tripPath,{fixture:d})).status,200);
  assert.equal((await http(tripPath,{fixture:financeSame})).status,404);
  assert.equal((await expectHttp(tripPath+"/submit",{fixture:f,method:"POST"})).trip.status,"submitted");
  const decision={decision:"approved",approved_amount:"900.00",decision_note:"Synthetic approved"};
  assert.equal((await http(tripPath+"/decision",{fixture:f,method:"POST",body:decision})).status,403);
  assert.equal((await http(tripPath+"/decision",{fixture:finance,method:"POST",body:decision})).status,404);
  assert.equal((await http(tripPath+"/decision",{fixture:financeSame,method:"POST",body:decision,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  const decided=await http(tripPath+"/decision",{fixture:financeSame,method:"POST",body:decision});
  assert.equal(decided.status,200);assert.equal(decided.body.trip.status,"authorized");
  const advancePath=tripPath+"/expenses";
  assert.deepEqual((await expectHttp(advancePath,{fixture:d})).expenses,[]);
  const advanceBody={funding_mode:"advance",category:"Fuel",expense_date:today,requested_amount:"100.00",justification:"Synthetic trip advance",client_request_id:randomUUID()};
  const advance=(await expectHttp(advancePath,{fixture:d,method:"POST",body:advanceBody},201)).expense;
  const advanceAction=advancePath+"/"+advance.expense_id;
  assert.equal((await expectHttp(advanceAction+"/review",{fixture:f,method:"POST",body:{decision:"endorse",review_note:"Synthetic advance review"}})).expense.status,"fleet endorsed");
  assert.equal((await expectHttp(advanceAction+"/decision",{fixture:financeSame,method:"POST",body:{decision:"approve",approved_amount:"100.00",decision_note:"Synthetic advance approval"}})).expense.status,"approved");
  assert.equal((await expectHttp(advanceAction+"/payment",{fixture:financeSame,method:"POST",body:{payment_confirmed:true,payment_reference:"C5-advance-"+randomUUID(),amount:"100.00"}},201)).payment.amount,"100.00");
  assert.equal((await expectHttp(tripPath+"/balance",{fixture:d})).balance.outstanding_advance,"100.00");
  assert.equal((await http(tripPath+"/balance",{fixture:other})).status,404);
  const settleBody={accounted_amount:"60.00",returned_amount:"40.00",return_confirmed:true,settlement_note:"Synthetic advance accounted",evidence_reference:"C5-receipt-"+randomUUID(),return_reference:"C5-return-"+randomUUID()};
  assert.equal((await http(advanceAction+"/settlement",{fixture:f,method:"POST",body:settleBody})).status,403);
  assert.equal((await http(advanceAction+"/settlement",{fixture:finance,method:"POST",body:settleBody})).status,404);
  assert.equal((await http(advanceAction+"/settlement",{fixture:financeSame,method:"POST",body:settleBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.trip_advance_settlements WHERE expense_id=$1",[advance.expense_id])).n,0);
  const settled=(await expectHttp(advanceAction+"/settlement",{fixture:financeSame,method:"POST",body:settleBody},201)).settlement;
  assert.equal(settled.accounted_amount,"60.00");assert.equal(settled.returned_amount,"40.00");
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.trip_advance_settlements WHERE expense_id=$1",[advance.expense_id])).n,1);
  assert.equal((await expectHttp(tripPath+"/balance",{fixture:d})).balance.outstanding_advance,"0.00");
  const odometer=(await one(pool,"SELECT current_odometer FROM public.vehicles WHERE vehicle_id=$1",[ownId])).current_odometer;
  assert.ok(Number.isInteger(odometer)&&odometer>=0);
  const dispatch=await http(tripPath+"/dispatch",{fixture:f,method:"POST",body:{safety_confirmed:true,starting_odometer:odometer,readiness_note:"Synthetic ready"}});
  assert.equal(dispatch.status,200);assert.equal(dispatch.body.trip.status,"dispatched");
  const unassignPath="/vehicles/"+ownId+"/unassignment";
  assert.equal((await http(unassignPath,{fixture:f,method:"POST",body:{assignmentId:assignment.assignment_id}})).status,409);
  assert.equal((await http(tripPath+"/departure",{fixture:f,method:"POST"})).status,403);
  assert.equal((await expectHttp(tripPath+"/departure",{fixture:d,method:"POST"})).trip.status,"in progress");
  assert.equal((await expectHttp(tripPath+"/return",{fixture:d,method:"POST",body:{final_odometer:odometer+10,return_note:"Synthetic returned"}})).trip.status,"return reported");
  assert.equal((await http(tripPath+"/complete",{fixture:d,method:"POST",body:{completion_note:"Synthetic done"}})).status,403);
  assert.equal((await expectHttp(tripPath+"/complete",{fixture:f,method:"POST",body:{completion_note:"Synthetic done"}})).trip.status,"completed");
  assert.equal((await one(pool,"SELECT status FROM public.trips WHERE trip_id=$1",[tripId])).status,"completed");
  const expenseList=await http(tripPath+"/expenses",{fixture:d});
  assert.equal(expenseList.status,200);assert.equal(expenseList.body.expenses.length,1);assert.equal(expenseList.body.expenses[0].expense_id,advance.expense_id);assert.equal(expenseList.body.expenses[0].advance_settled,true);
  assert.equal((await expectHttp(unassignPath,{fixture:f,method:"POST",body:{assignmentId:assignment.assignment_id}})).vehicle.status,"available");
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.vehicle_assignment_history WHERE vehicle_id=$1 AND unassigned_at IS NULL",[ownId])).n,0);
  const budgetBody={vehicle_id:ownId,requested_amount:"500.00",justification:"Synthetic maintenance"};
  const submitted=await http("/maintenance/budgets",{fixture:f,method:"POST",body:budgetBody});
  assert.equal(submitted.status,201);const requestId=submitted.body.request.request_id;
  const budgetDecision={decision:"approved",approved_amount:"450.00",decision_note:"Synthetic review"};
  assert.equal((await http("/maintenance/budgets/"+requestId+"/decision",{fixture:f,method:"POST",body:budgetDecision})).status,403);
  const approved=await http("/maintenance/budgets/"+requestId+"/decision",{fixture:financeSame,method:"POST",body:budgetDecision});
  assert.equal(approved.status,200);assert.equal(approved.body.request.status,"approved");
  assert.equal((await one(pool,"SELECT status FROM public.maintenance_financial_requests WHERE request_id=$1",[requestId])).status,"approved");
  const fuelBody={budget_month:today.slice(0,7),justification:"Synthetic fuel",items:[{vehicle_id:ownId,energy_type:"petrol",requested_litres:"10.00",price_per_litre:"1500.00",is_included:true}]};
  assert.equal((await http("/fuel-budgets",{fixture:financeSame,method:"POST",body:fuelBody})).status,403);
  const draft=await http("/fuel-budgets",{fixture:f,method:"POST",body:fuelBody});
  assert.equal(draft.status,201);const proposalId=draft.body.proposal.proposal_id;
  assert.equal((await http("/fuel-budgets/"+proposalId,{fixture:financeSame})).status,404);
  assert.equal((await expectHttp("/fuel-budgets/"+proposalId+"/submit",{fixture:f,method:"POST"})).proposal.status,"submitted");
  const fuelDecision=await http("/fuel-budgets/"+proposalId+"/decision",{fixture:financeSame,method:"POST",body:{decision:"approved",decision_note:"Synthetic approved"}});
  assert.equal(fuelDecision.status,200);assert.equal(fuelDecision.body.proposal.status,"approved");assert.equal(fuelDecision.body.proposal.submitted_total,"15000.00");
  assert.equal((await one(pool,"SELECT status FROM public.fuel_budget_proposals WHERE proposal_id=$1",[proposalId])).status,"approved");
  const withdrawal=await http("/vehicles/"+ownId+"/withdraw",{fixture:f,method:"POST",body:{reason:"Synthetic safety withdrawal"}});
  assert.equal(withdrawal.status,200);assert.equal(withdrawal.body.withdrawal.status,"out of service");
  assert.equal((await one(pool,"SELECT status FROM public.vehicles WHERE vehicle_id=$1",[ownId])).status,"out of service");
  console.log("ADM06D2C5_MOUNTED_ASSIGNMENT_TRIP_FINANCE_WRITES_VERIFIED");
  const expensePath=tripPath+"/expenses",expenseBody={funding_mode:"reimbursement",category:"Fuel",expense_date:today,requested_amount:"120.00",justification:"Synthetic trip expense",evidence_reference:"C5-expense-"+randomUUID(),client_request_id:randomUUID()};
  assert.equal((await http(expensePath,{fixture:f,method:"POST",body:expenseBody})).status,403);
  assert.equal((await http(expensePath,{fixture:d,method:"POST",body:expenseBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  const expense=(await expectHttp(expensePath,{fixture:d,method:"POST",body:expenseBody},201)).expense;
  assert.equal(expense.status,"submitted");
  const expenseAction=expensePath+"/"+expense.expense_id,review={decision:"endorse",review_note:"Synthetic review"};
  assert.equal((await http(expenseAction+"/review",{fixture:other,method:"POST",body:review})).status,404);
  assert.equal((await http(expenseAction+"/review",{fixture:d,method:"POST",body:review})).status,403);
  assert.equal((await expectHttp(expenseAction+"/review",{fixture:f,method:"POST",body:review})).expense.status,"fleet endorsed");
  assert.equal((await http(expenseAction+"/review",{fixture:f,method:"POST",body:review})).status,409);
  const expenseDecision={decision:"approve",approved_amount:"100.00",decision_note:"Synthetic finance review"};
  assert.equal((await http(expenseAction+"/decision",{fixture:finance,method:"POST",body:expenseDecision})).status,404);
  assert.equal((await expectHttp(expenseAction+"/decision",{fixture:financeSame,method:"POST",body:expenseDecision})).expense.status,"approved");
  const paymentBody={payment_confirmed:true,payment_reference:"C5-payment-"+randomUUID(),amount:"100.00"};
  assert.equal((await http(expenseAction+"/payment",{fixture:financeSame,method:"POST",body:paymentBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.trip_expense_payments WHERE expense_id=$1",[expense.expense_id])).n,0);
  assert.equal((await expectHttp(expenseAction+"/payment",{fixture:financeSame,method:"POST",body:paymentBody},201)).payment.amount,"100.00");
  const paid=(await expectHttp(expensePath,{fixture:d})).expenses;
  assert.equal(paid.length,2);assert.ok(paid.every(row=>row.payment_recorded===true));
  const balance=(await expectHttp(tripPath+"/balance",{fixture:d})).balance;
  assert.deepEqual(balance,{approved:"200.00",paid:"200.00",returned:"40.00",accounted:"160.00",outstanding_advance:"0.00",approved_unpaid:"0.00"});
  assert.deepEqual((await expectHttp(tripPath+"/balance",{fixture:financeSame})).balance,balance);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.trip_expense_payments WHERE expense_id=$1",[expense.expense_id])).n,1);
  // Maintenance starts on the withdrawn vehicle using the already-approved
  // request, then records completion, independent financial reconciliation,
  // and a separate safety confirmation.
  const maintenancePath="/vehicles/"+ownId+"/maintenance",startBody={requestId,odometer_reading:odometer+10};
  assert.equal((await http(maintenancePath+"/start",{fixture:financeSame,method:"POST",body:startBody})).status,403);
  const startedMaintenance=await expectHttp(maintenancePath+"/start",{fixture:f,method:"POST",body:startBody},201);
  assert.equal(startedMaintenance.vehicle.status,"maintenance");assert.equal(startedMaintenance.maintenance.status,"in progress");
  const recordPath=maintenancePath+"/"+startedMaintenance.maintenance.maintenance_id;
  assert.equal((await http(maintenancePath+"/start",{fixture:f,method:"POST",body:startBody})).status,409);
  const completeBody={odometer_reading:odometer+10,actual_cost:"400.00",completion_note:"Synthetic maintenance complete",invoice_reference:"C5-invoice-"+randomUUID()};
  assert.equal((await expectHttp(recordPath+"/complete",{fixture:f,method:"POST",body:completeBody})).maintenance.status,"completed");
  const reconcileBody={decision:"accepted",review_note:"Synthetic reconciliation"};
  assert.equal((await http(recordPath+"/reconcile",{fixture:f,method:"POST",body:reconcileBody})).status,403);
  assert.equal((await http(recordPath+"/reconcile",{fixture:finance,method:"POST",body:reconcileBody})).status,404);
  const reconciled=(await expectHttp(recordPath+"/reconcile",{fixture:financeSame,method:"POST",body:reconcileBody},201)).reconciliation;
  assert.equal(reconciled.remaining_amount,"50.00");assert.equal(reconciled.decision,"accepted");
  const readyBody={readiness_note:"Synthetic safe to return",safety_confirmed:true};
  assert.equal((await http(recordPath+"/ready",{fixture:f,method:"POST",body:readyBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await one(pool,"SELECT status FROM public.vehicles WHERE vehicle_id=$1",[ownId])).status,"maintenance");
  assert.equal((await expectHttp(recordPath+"/ready",{fixture:f,method:"POST",body:readyBody})).vehicle.status,"available");
  assert.equal((await one(pool,"SELECT status FROM public.vehicles WHERE vehicle_id=$1",[ownId])).status,"available");
  console.log("ADM06D2C5_MOUNTED_EXPENSE_MAINTENANCE_WRITES_VERIFIED");
  // Metadata registration/review, raw upload and explicit audit-writing
  // download are separate from the deliberately unconverted metadata list.
  const docPath="/documents/driver/"+recipientId,docBody={document_type:"Driving licence",document_reference:"C5-doc-"+randomUUID(),expiry_date:today};
  assert.equal((await http(docPath,{fixture:f,method:"POST",body:docBody})).status,403);
  assert.equal((await http(docPath,{fixture:d,method:"POST",body:docBody,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await http("/documents/driver/"+driver.member,{fixture:d,method:"POST",body:docBody})).status,404);
  const doc=(await expectHttp(docPath,{fixture:d,method:"POST",body:docBody},201)).document;
  assert.equal(doc.status,"submitted");
  const reviewPath=docPath+"/"+doc.document_id+"/review",filePath=docPath+"/"+doc.document_id+"/file",downloadPath=filePath+"/download";
  const syntheticBytes=Buffer.from("%PDF-1.7 C5 disposable format witness"),uploadHeaders={"content-type":"application/pdf"};
  assert.equal((await http(filePath,{fixture:d,method:"PUT",raw:syntheticBytes,headers:{...uploadHeaders,"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await http(filePath,{fixture:f,method:"PUT",raw:syntheticBytes,headers:uploadHeaders})).status,403);
  assert.equal((await http(filePath,{fixture:d,method:"PUT",raw:Buffer.from("not-a-document"),headers:uploadHeaders})).status,400);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.fleet_document_files WHERE document_id=$1",[doc.document_id])).n,0);
  const uploaded=await expectHttp(filePath,{fixture:d,method:"PUT",raw:syntheticBytes,headers:uploadHeaders},201);
  assert.equal(uploaded.file.scan_status,"pending");assert.equal(uploaded.file.byte_length,syntheticBytes.length);
  assert.equal((await http(downloadPath,{fixture:d,method:"POST"})).status,404);
  assert.equal((await http(filePath,{fixture:d})).status,403);
  const auditCount=async()=>(await one(pool,"SELECT count(*)::int AS n FROM public.fleet_document_access_events WHERE document_id=$1",[doc.document_id])).n;
  assert.equal(await auditCount(),0);
  // Use only the existing offline adapter in disposable CI to exercise the
  // clean-only boundary; this is not an actual scanner qualification.
  const {recordTrustedScanResult}=require("../src/modules/documents/tenant-document.service.js");
  const sha256=createHash("sha256").update(syntheticBytes).digest("hex");
  await recordTrustedScanResult(pool,{organizationId:f.org,documentId:doc.document_id,sha256,verdict:"clean",scannerReference:"synthetic-ci-only"});
  assert.equal((await http(downloadPath,{fixture:other,method:"POST"})).status,404);
  assert.equal((await http(downloadPath,{fixture:financeSame,method:"POST"})).status,403);
  assert.equal((await http(downloadPath,{fixture:d,method:"POST",headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal(await auditCount(),0);
  const reviewBody={decision:"accepted",review_note:"Synthetic review"};
  assert.equal((await http(reviewPath,{fixture:d,method:"POST",body:reviewBody})).status,403);
  assert.equal((await expectHttp(reviewPath,{fixture:f,method:"POST",body:reviewBody})).document.status,"accepted");
  const file=await http(downloadPath,{fixture:d,method:"POST"});
  assert.equal(file.status,200);assert.deepEqual(file.body,syntheticBytes);
  assert.equal(file.headers["content-type"],"application/pdf");assert.equal(file.headers["content-disposition"],'attachment; filename="document.pdf"');
  assert.equal(file.headers["x-content-type-options"],"nosniff");assert.equal(file.cache,"no-store");
  assert.equal(await auditCount(),1);
  assert.equal((await one(pool,"SELECT accessed_by_membership_id::text AS id FROM public.fleet_document_access_events WHERE document_id=$1",[doc.document_id])).id,recipientId);
  assert.equal((await http(docPath,{fixture:d})).status,403);
  console.log("ADM06D2C5_MOUNTED_DOCUMENT_WRITE_DOWNLOAD_VERIFIED");

  const plate="C5H"+randomBytes(5).toString("hex");
  const body={plate_number:plate,make:"Synthetic",model:"HTTP",year:2022,current_odometer:1};
  const count=async()=> (await one(pool,"SELECT count(*)::int AS n FROM public.vehicles WHERE plate_number=$1",[plate])).n;
  assert.equal((await http("/vehicles",{fixture:f,method:"POST",body,headers:{"x-fmr-csrf":"invalid"}})).status,403);
  assert.equal((await http("/vehicles",{fixture:f,method:"POST",body,headers:{origin:"https://untrusted.example.invalid"}})).status,403);
  assert.equal(await count(),0);
  const created=await http("/vehicles",{fixture:f,method:"POST",body});
  assert.equal(created.status,201);assert.equal(created.body.vehicle.plate_number,plate);
  assert.equal(await count(),1);
  assert.equal((await http("/vehicles",{fixture:f,method:"POST",body})).status,409);
  assert.equal(await count(),1);
  assert.equal((await one(pool,"SELECT organization_id::text AS org FROM public.vehicles WHERE plate_number=$1",[plate])).org,f.org);
  const grant=await preflight(f.credential,f.version,{method:"GET"});
  assert.ok(grant.next);
  await assert.rejects(service.listTenantVehicles(runtime,{...grant.access}),TenantAccessDenied);
  await assert.rejects(service.createTenantVehicle(runtime,grant.access,{...body,plate_number:plate+"x"}),TenantAccessDenied);
  assert.ok((await service.listTenantVehicles(runtime,grant.access)).vehicles.some(row=>row.vehicle_id===ownId));
  await assert.rejects(service.listTenantVehicles(runtime,grant.access),TenantAccessDenied);
  assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:f.credential,expectedVersion:f.version}),true);
  assert.equal((await http("/vehicles",{fixture:f})).status,401);
  assert.equal((await http("/vehicles",{fixture:f,method:"POST",body:{...body,plate_number:plate+"x"}})).status,401);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.vehicles WHERE plate_number=$1",[plate+"x"])).n,0);
  console.log("ADM06D2C5_MOUNTED_VEHICLE_HTTP_BOUNDARY_VERIFIED");
 }finally{
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  rmSync(dir,{recursive:true,force:true});
 }
}
// Genuine virtual-authenticator registration/assertion through the candidate
// authentication router, actual restricted business router and logout. The
// only test-specific HTTP endpoint is the synthetic enrollment bootstrap.
async function verifyCandidateBrowser(){
 Object.assign(env,{RUN_ADM06A_INTEGRATION:"1",RUN_ADM06C_INTEGRATION:"1",RUN_ADM06D1_INTEGRATION:"1",RUN_ADM06D2B2_INTEGRATION:"1",
  RUN_ADM06D2C2_INTEGRATION:"1",RUN_ADM06D2C3_INTEGRATION:"1",RUN_ADM06D2C4_INTEGRATION:"1",
  db_user:"fleet_master_ci",db_password:"ci_only_app_password"});
 // Lower-case fixture identity is required by the existing admission guard.
 // The actual application pool was initialized with the distinct upper-case
 // C5 runtime credentials; positively verify it remains restricted.
 assert.equal(candidateEnabled(),true);
 assert.equal((await one(runtime,"SELECT session_user AS role")).role,"fleet_master_c5_runtime_ci");
 const {createAdmissionIntegrationPool,createAdmittedCredentialVerifier}=require("../src/modules/auth/admitted-credential-verifier.mts");
 const {createAdmission}=require("../src/modules/auth/shared-auth-admission.mts");
 const {verifyCredentials}=require("../src/modules/auth/auth.service.js");
 const {createPrivilegedSessionService}=require("../src/modules/auth/privileged-session-service.cjs");
 const {registrationOptions,verifyEnrollment}=require("../src/modules/auth/enrollment-registration.cjs");
 const {createRecoveryPool,createRecoveryHandlers,createPasswordPolicy,hashResetPassword,verifyCandidatePassword}=require("../src/modules/auth/password-recovery.cjs");
 const bcrypt=require("bcryptjs"),express=require("express");
 const ciPool=(user,password)=>new Pool({host:"127.0.0.1",port,database:"fleet_master_assignment_test",user,password,ssl:false,max:2,connectionTimeoutMillis:3000,query_timeout:5000});
 const issuer=ciPool("fleet_master_preauth_issuer_ci","ci_only_preauth_issuer");
 const claim=ciPool("fleet_master_preauth_claim_ci","ci_only_preauth_claim");
 const finalizer=ciPool("fleet_master_preauth_final_ci","ci_only_preauth_final");
 const reconciliation=ciPool("fleet_master_preauth_recon_ci","ci_only_preauth_recon");
 const admission=createAdmissionIntegrationPool(),admissionKey=randomBytes(32),recovery=createRecoveryPool();
 const registrationPool=ciPool("fleet_master_invite_register_executor","ci_only_invite_register_executor");
 const verificationPool=ciPool("fleet_master_email_challenge_consumer","ci_only_email_challenge_consumer");
 const challengeIssuer=ciPool("fleet_master_email_challenge_issuer","ci_only_email_challenge_issuer");
 const invitationExecutor=ciPool("fleet_master_c5_invitation_ci","ci_only_fleet_master_c5_invitation_ci");
 const membershipExecutor=ciPool("fleet_master_c5_membership_ci","ci_only_fleet_master_c5_membership_ci");
 const invitationKey=randomBytes(32),invitationKeyId="c5-fixture-only";
 const policy=createPasswordPolicy(new Set(["synthetic-blocked-password"])),delivered=new Map();
 const dir=mkdtempSync(join(tmpdir(),"fmr-c5-browser-"));
 let server;const registered=new Set();
 try{
  // C4 has explicitly removed only the independently verified terminated
  // worker leases. Never clear unknown or in-flight lease rows.
  assert.equal((await one(admission,"SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).n,0);
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  await admission.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL WHERE singleton=true");
  const admin=await seed("admin"),controllerAdmin=await seed("admin"),driver=await seed("Driver"),appAdmin=await seed("admin"),appDriver=await seed("Driver"),appFleet=await seed("Fleet Manager"),appFinance=await seed("Finance Manager");
  // Genuine privileged sign-in must accept the exact recovery KDF, including
  // a valid password beyond bcrypt's byte ceiling. Driver recovery below
  // exercises actual issuance/consumption, revocation, and new-password login.
  const password="synthetic-"+randomUUID()+randomUUID()+randomUUID(),controllerPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID();
  const oldDriverPassword="synthetic-"+randomUUID(),driverPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID();
  const appAdminPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID(),appDriverPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID();
  const appDriverNewPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID(),appFleetPassword="synthetic-"+randomUUID()+randomUUID()+randomUUID(),appFinancePassword="synthetic-"+randomUUID()+randomUUID()+randomUUID();
  const appRecoveryFile=join(dir,"app-driver-recovery.json"),appInvitationFile=join(dir,"app-invitation.json"),appVerificationFile=join(dir,"app-verification.json");
  const appInvitePassword="synthetic-"+randomUUID();
  const writeMailbox=(path,payload)=>{writeFileSync(path+".tmp",JSON.stringify(payload),{mode:0o600,flag:"wx"});renameSync(path+".tmp",path);};
  const appPending=await seed("Driver",false,appAdmin.org);
  const appPendingEmployee=(await one(pool,"UPDATE public.organization_memberships SET status='pending' WHERE membership_id=$1 RETURNING employee_id",[appPending.member])).employee_id;
  const appInvitation={email:randomUUID()+"@example.invalid",employeeId:"C5APP-"+randomUUID(),role:"Driver"};
  const oldDriverHash=await bcrypt.hash(oldDriverPassword,10);
  await pool.query("UPDATE public.users SET password=$2 WHERE id=$1",[admin.uid,await hashResetPassword(password,policy)]);
  await pool.query("UPDATE public.users SET password=$2 WHERE id=$1",[controllerAdmin.uid,await hashResetPassword(controllerPassword,policy)]);
  await pool.query("UPDATE public.users SET password=$2 WHERE id=$1",[driver.uid,oldDriverHash]);
  for(const [user,pwd] of [[appAdmin,appAdminPassword],[appDriver,appDriverPassword],[appFleet,appFleetPassword],[appFinance,appFinancePassword]])await pool.query("UPDATE public.users SET password=$2,firstname=$3,lastname=$4 WHERE id=$1",[user.uid,await hashResetPassword(pwd,policy),"Synthetic","App witness"]);
  const appOldHash=(await one(pool,"SELECT password FROM public.users WHERE id=$1",[appDriver.uid])).password;
  const appDriverOldSession=await issue(appDriver,{verifiedPasswordHash:appOldHash});assert.ok(appDriverOldSession);
  const maxBcrypt="x".repeat(72),maxHash=await bcrypt.hash(maxBcrypt,10);
  assert.equal(await verifyCandidatePassword(maxBcrypt,maxHash),true);
  assert.equal(await verifyCandidatePassword(maxBcrypt+"y",maxHash),false);
  const oldSessions=[await issue(driver,{verifiedPasswordHash:oldDriverHash}),await issue(driver,{verifiedPasswordHash:oldDriverHash})];
  assert.ok(oldSessions.every(Boolean));assert.notEqual(oldSessions[0].session.sid,oldSessions[1].session.sid);
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],{stdio:"ignore",timeout:10000});
  const cert=readFileSync(certPath),pin=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
  const app=express();app.disable("x-powered-by");app.use(express.json({limit:"16kb",inflate:false}));
  server=https.createServer({key:readFileSync(keyPath),cert},app);
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const origin="https://localhost:"+server.address().port;
  const enroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:admin.email});
  const controllerEnroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:controllerAdmin.email});
  const appEnroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:appAdmin.email});
  const appFleetEnroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:appFleet.email});
  const appFinanceEnroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:appFinance.email});
  const privilegedService=await createPrivilegedSessionService({origin,issuerPool:issuer,claimPool:claim,admissionPool:admission,admissionKey,finalizerPool:finalizer,reconciliationPool:reconciliation});
  const acquire=createAdmission({pool:admission,key:admissionKey});
  const admitted=createAdmittedCredentialVerifier({acquire,verify:verifyCredentials});
  const recoveryHandlers=createRecoveryHandlers({pool:recovery,acquire,expectedOrigin:origin,policy,
    deliverSynthetic:async({email,token})=>{
      assert.ok([driver.email,appDriver.email].includes(email));delivered.set(email,token);
      // A trusted synthetic inbox is shared with the fixture process by a
      // disposable local file, never through the application or HTTP response.
      if(email===appDriver.email)writeMailbox(appRecoveryFile,{token});
    }});
  app.locals.c5OpaqueAuth=Object.freeze({expectedOrigin:origin,csrfKey,privilegedService,recoveryHandlers,verifyLogin:(_input,req)=>admitted(req)});
  app.locals.c5Restricted=Object.freeze({invitation:invitationExecutor,membership:membershipExecutor,delivery:Object.freeze({key:invitationKey,keyId:invitationKeyId})});
  app.get("/",(_req,res)=>res.type("html").send("<!doctype html><title>Disposable C5 browser</title>"));
  // Serve the separately built candidate App only from the runner temp directory.
  assert.ok(typeof env.RUNNER_TEMP==="string"&&env.RUNNER_TEMP.length>0);
  const appBuild=resolve(env.RUNNER_TEMP,"fmr-c5-ui-dist");
  assert.ok(readFileSync(join(appBuild,"index.html")).length>0);
  app.use("/assets",express.static(join(appBuild,"assets"),{index:false,dotfiles:"deny",fallthrough:false}));
  for(const path of ["/login","/admin","/driver","/fleet-manager","/finance-manager","/recover-account","/reset-password","/create-account","/verify-account","/secure-session"]){
   app.get(path,(_req,res)=>res.set("Cache-Control","no-store").sendFile(join(appBuild,"index.html")));
  }
  // Serve exactly the existing candidate transport/controller modules, not
  // an alternate authorization implementation or an arbitrary file route.
  for(const file of ["cookie-api.js","cookie-session.js"]){
   app.get("/fixture-ui/"+file,(_req,res)=>res.type("application/javascript").sendFile(resolve(__dirname,"../../frontend/src/services",file)));
  }
  for(const [path,user,registration] of [["/finish",admin,enroll],["/finish-controller",controllerAdmin,controllerEnroll],["/finish-app",appAdmin,appEnroll],["/finish-fleet",appFleet,appFleetEnroll],["/finish-finance",appFinance,appFinanceEnroll]]){
   app.post(path,async(req,res)=>{
    if(req.secure!==true||req.socket.remoteAddress!=="127.0.0.1"||req.headers.origin!==origin||req.headers["x-fmr-request"]!=="1"||registered.has(path))return res.sendStatus(403);
    try{
     const proof=await verifyEnrollment({response:req.body,expectedChallengeDigest:registration.challengeDigest,origin});
     if(!proof)return res.sendStatus(403);
     await pool.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,$4)",[user.uid,proof.credentialId,proof.spki,proof.counter]);
     registered.add(path);return res.sendStatus(204);
    }catch{return res.sendStatus(503);}
   });
  }
  app.use("/api/tenant/auth",require("../src/modules/auth/tenant-auth.routes.js"));
  require("../src/config/candidate-onboarding.js").mountCandidateOnboarding(app);
  app.use("/api/tenant",require("../src/modules/tenant/tenant.routes.js"));
  function post(path,body,headers={}){
   return new Promise((ok,fail)=>{
    const request=https.request(origin+"/api/tenant"+(path.startsWith("/onboarding/")||path==="/invitations"||path.startsWith("/invitations/")||path.startsWith("/employees/")?"":"/auth")+path,{method:"POST",family:4,ca:cert,timeout:20000,
      headers:{"content-type":"application/json","x-fmr-request":"1",origin,...headers}},response=>{
     let text="";response.setEncoding("utf8");response.on("data",d=>{text+=d;});
     response.on("end",()=>{try{ok({status:response.statusCode,body:text?JSON.parse(text):null,cookie:response.headers["set-cookie"]});}catch(e){fail(e);}});
     response.on("error",fail);
    });
    request.on("error",fail);request.on("timeout",()=>request.destroy(Error("Recovery HTTP timeout")));
    request.end(JSON.stringify(body));
   });
  }
  const unknown=await post("/recovery/request",{email:randomUUID()+"@example.invalid"});
  assert.equal(unknown.status,202);assert.equal(delivered.size,0);
  assert.equal((await post("/recovery/request",{email:driver.email},{origin:"https://untrusted.example.invalid"})).status,403);
  const requested=await post("/recovery/request",{email:driver.email});
  assert.equal(requested.status,202);assert.deepEqual(requested.body,unknown.body);assert.equal(requested.cookie,undefined);
  const token=delivered.get(driver.email);assert.ok(token);assert.ok(!JSON.stringify(requested.body).includes(token));
  assert.equal((await post("/recovery/consume",{token,newPassword:driverPassword})).status,204);
  assert.equal((await post("/recovery/consume",{token,newPassword:driverPassword})).status,400);
  for(const prior of oldSessions)assert.equal(await read(prior.credential),null);
  const revoked=(await one(pool,"SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id=$1 AND revoked_at IS NOT NULL AND revocation_reason='password_reset'",[driver.uid])).n;
  assert.equal(revoked,2);
  assert.equal((await post("/login",{email:driver.email,password:oldDriverPassword,organizationId:driver.org})).status,401);
  console.log("ADM06D2C5_MOUNTED_RECOVERY_REVOCATION_VERIFIED");
  // Trusted synthetic invitation preparation only; privileged issuance and
  // delivery are separate gates. Exercise the existing restricted public
  // claim routines through the same mounted TLS route composition as app.js.
  const {invitationDigest}=require("../src/modules/accounts/tenant-invitation-credential.cjs");
  const {issueEmailChallenge}=require("../src/modules/accounts/tenant-email-challenge.cjs");
  const onboardingAdmin=await seed("admin");
  const invite={invitationId:randomUUID(),secret:randomBytes(32).toString("base64url"),
    firstname:"Synthetic",lastname:"Invited",password:"synthetic-"+randomUUID()};
  const email=randomUUID()+"@example.invalid",employeeId="C5INV-"+randomUUID();
  await pool.query("WITH tick AS MATERIALIZED (SELECT clock_timestamp() t) INSERT INTO fmr_onboarding.invitations(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at) SELECT $1,$2,$3,$4,$5,'Driver',$6,t,t+interval '24 hours' FROM tick",
    [onboardingAdmin.org,invite.invitationId,onboardingAdmin.member,email,employeeId,invitationDigest(invite.secret)]);
  const regPath="/onboarding/registration",verifyPath="/onboarding/verification";
  assert.equal((await post(regPath,invite)).status,503);
  app.locals.c5Onboarding=Object.freeze({registration:registrationPool,verification:verificationPool});
  const headersInvalid=[{origin:"https://untrusted.example.invalid"},{"x-fmr-request":"0"},{authorization:"Bearer synthetic"},{cookie:"__Host-fmr_session="+generateSessionCredential()},{"x-fmr-session-version":randomUUID()}];
  for(const headers of headersInvalid)assert.equal((await post(regPath,invite,headers)).status,403);
  assert.equal((await post(regPath+"?ignored=1",invite)).status,400);
  assert.equal((await post(regPath,{...invite,role:"admin"})).status,403);
  assert.equal((await post(regPath,{...invite,secret:randomBytes(32).toString("base64url")})).status,403);
  // A disposable privilege-drift negative control, with no runtime grant
  // changes. This valid claim must not create a row under broadened ACL.
  await pool.query("GRANT SELECT(id) ON public.users TO fleet_master_invite_register_executor");
  try{assert.equal((await post(regPath,invite)).status,503);}
  finally{await pool.query("REVOKE SELECT(id) ON public.users FROM fleet_master_invite_register_executor");}
  assert.equal((await one(pool,"SELECT count(*)::int n FROM public.users WHERE email=$1",[email])).n,0);
  const registration=await post(regPath,invite);
  assert.equal(registration.status,201);assert.equal(registration.cookie,undefined);
  const projected=registration.body.registration;
  assert.deepEqual(Object.keys(registration.body).sort(),["registration","success"]);
  assert.equal(projected.invitationId,invite.invitationId);assert.equal(projected.organizationId,onboardingAdmin.org);assert.equal(projected.status,"pending");
  assert.ok(!JSON.stringify(registration.body).includes(invite.secret)&&!JSON.stringify(registration.body).includes(invite.password));
  const invited=await one(pool,"SELECT id,status,role,employee_id,password FROM public.users WHERE email=$1",[email]);
  assert.equal(invited.status,"pending");assert.equal(invited.role,null);assert.equal(invited.employee_id,null);
  assert.equal(await bcrypt.compare(invite.password,invited.password),true);
  assert.equal((await post(regPath,invite)).status,403);
  const invitedLogin={email,password:invite.password,organizationId:onboardingAdmin.org};
  assert.equal((await post("/login",invitedLogin)).status,401);
  const challenge=await issueEmailChallenge(challengeIssuer,{organizationId:onboardingAdmin.org,invitationId:invite.invitationId});
  assert.equal(challenge.ok,true);assert.equal(challenge.email,email);
  const proof={challengeId:challenge.challengeId,secret:challenge.secret};
  assert.notEqual(proof.secret,invite.secret);
  assert.equal((await post(verifyPath,proof,{origin:"https://untrusted.example.invalid"})).status,403);
  assert.equal((await post(verifyPath,proof,{cookie:"__Host-fmr_session="+generateSessionCredential()})).status,403);
  assert.equal((await post(verifyPath,{...proof,secret:invite.secret})).status,403);
  await pool.query("GRANT EXECUTE ON FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text) TO fleet_master_email_challenge_consumer");
  try{assert.equal((await post(verifyPath,proof)).status,503);}
  finally{await pool.query("REVOKE EXECUTE ON FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text) FROM fleet_master_email_challenge_consumer");}
  assert.equal((await one(pool,"SELECT status FROM public.users WHERE id=$1",[invited.id])).status,"pending");
  const verified=await post(verifyPath,proof);
  assert.equal(verified.status,200);assert.equal(verified.cookie,undefined);
  assert.deepEqual(verified.body,{success:true,verification:{ok:true,organizationId:onboardingAdmin.org,membershipId:projected.membershipId,accountStatus:"approved",membershipStatus:"pending"}});
  assert.ok(!JSON.stringify(verified.body).includes(proof.secret));
  assert.equal((await post(verifyPath,proof)).status,403);
  assert.equal((await post("/login",invitedLogin)).status,401);
  assert.deepEqual(await one(pool,"SELECT u.status account,m.status membership,m.role,m.employee_id FROM public.users u JOIN public.organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2",[invited.id,onboardingAdmin.org]),{account:"approved",membership:"pending",role:"Driver",employee_id:employeeId});
  assert.equal((await one(pool,"SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[invited.id])).n,0);
  assert.equal((await one(pool,"SELECT count(*)::int n FROM fmr_onboarding.identity_verifications WHERE proof_id=$1 AND user_id=$2",[proof.challengeId,invited.id])).n,1);
  console.log("ADM06D2C5_MOUNTED_INVITED_REGISTRATION_VERIFIED");
  // Separate tenant and exact private opaque assurance: issue + encrypted
  // outbox, public claims and account approval without general runtime grants.
  const restrictedAdmin=await seed("admin",true),restrictedDriver=await seed("Driver");
  const issuedDriver=await issue(restrictedDriver);assert.ok(issuedDriver);
  const proofHeaders=(credential,version)=>({cookie:"__Host-fmr_session="+credential,"x-fmr-session-version":version,"x-fmr-csrf":deriveCsrfToken(credential,csrfKey)});
  const adminProof=proofHeaders(restrictedAdmin.credential,restrictedAdmin.version);
  const driverProof=proofHeaders(issuedDriver.credential,issuedDriver.session.sessionVersion);
  const newInvite={email:randomUUID()+"@example.invalid",employeeId:"C5-P-"+randomUUID(),role:"Driver"};
  const invitationPath="/invitations";
  assert.equal((await post(invitationPath,newInvite,driverProof)).status,403);
  assert.equal((await post(invitationPath,newInvite,{...adminProof,"x-fmr-csrf":"invalid"})).status,403);
  assert.equal((await post(invitationPath,newInvite,{...adminProof,"x-fmr-session-version":randomUUID()})).status,409);
  assert.equal((await post(invitationPath,{...newInvite,role:"admin"},adminProof)).status,400);
  assert.equal((await post(invitationPath,{...newInvite,organizationId:driver.org},adminProof)).status,400);
  await pool.query("GRANT SELECT(id) ON public.users TO fleet_master_c5_invitation_ci");
  try{assert.equal((await post(invitationPath,newInvite,adminProof)).status,503);}
  finally{await pool.query("REVOKE SELECT(id) ON public.users FROM fleet_master_c5_invitation_ci");}
  assert.equal((await one(pool,"SELECT count(*)::int n FROM fmr_onboarding.invitations WHERE organization_id=$1 AND email=$2",[restrictedAdmin.org,newInvite.email])).n,0);
  // The issuing login cannot commit an invitation without its queued row.
  const orphan=await invitationExecutor.connect(),orphanId=randomUUID();
  try{
   await orphan.query("BEGIN");
   const args=[restrictedAdmin.sid,restrictedAdmin.version,restrictedAdmin.digest,restrictedAdmin.uid,restrictedAdmin.org,restrictedAdmin.member,orphanId,newInvite.email,newInvite.employeeId,newInvite.role,invitationDigest(randomBytes(32).toString("base64url"))];
   const attempt=await one(orphan,"SELECT fmr_onboarding.c5_issue($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",args);
   assert.equal(attempt.result.ok,true);
   await assert.rejects(orphan.query("COMMIT"),{code:"23503"});
  }finally{await orphan.query("ROLLBACK").catch(()=>{});orphan.release(true);}
  assert.equal((await one(pool,"SELECT count(*)::int n FROM fmr_onboarding.invitations WHERE invitation_id=$1",[orphanId])).n,0);
  await assert.rejects(invitationExecutor.query("SELECT credential_digest FROM fmr_onboarding.invitations"),{code:"42501"});
  await assert.rejects(membershipExecutor.query("SELECT action FROM fmr_membership.decisions"),{code:"42501"});
  const issuedInvitation=await post(invitationPath,newInvite,adminProof);
  assert.equal(issuedInvitation.status,201);assert.equal(issuedInvitation.cookie,undefined);
  const issuedProjection=issuedInvitation.body.invitation;
  assert.deepEqual(Object.keys(issuedProjection).sort(),["actorMembershipId","deliveryStatus","expiresAt","invitationId","ok","organizationId"]);
  assert.equal(issuedProjection.organizationId,restrictedAdmin.org);assert.equal(issuedProjection.actorMembershipId,restrictedAdmin.member);assert.equal(issuedProjection.deliveryStatus,"queued");
  assert.equal((await post(invitationPath,newInvite,adminProof)).status,409);
  const queued=await one(pool,"SELECT i.credential_digest,i.email,d.key_id,d.nonce,d.auth_tag,d.ciphertext FROM fmr_onboarding.invitations i JOIN fmr_onboarding.invitation_delivery d USING(organization_id,invitation_id) JOIN fmr_onboarding.c5_delivery_required q USING(organization_id,invitation_id) WHERE i.organization_id=$1 AND i.invitation_id=$2",[restrictedAdmin.org,issuedProjection.invitationId]);
  const {openInvitationDelivery}=require("../src/modules/accounts/invitation-delivery-envelope.cjs");
  const decrypted=openInvitationDelivery(invitationKey,invitationKeyId,{organizationId:restrictedAdmin.org,invitationId:issuedProjection.invitationId},{version:1,keyId:queued.key_id,nonce:queued.nonce,tag:queued.auth_tag,ciphertext:queued.ciphertext});
  assert.equal(decrypted.email,newInvite.email);assert.equal(decrypted.expiresAt,issuedProjection.expiresAt);assert.equal(invitationDigest(decrypted.secret),queued.credential_digest);
  assert.ok(!JSON.stringify(issuedInvitation.body).includes(decrypted.secret)&&!queued.ciphertext.includes(decrypted.secret));
  const employeePassword="synthetic-"+randomUUID();
  const registrationP=await post(regPath,{invitationId:issuedProjection.invitationId,secret:decrypted.secret,firstname:"Synthetic",lastname:"Restricted",password:employeePassword});
  assert.equal(registrationP.status,201);
  const target=registrationP.body.registration.membershipId,targetPath="/employees/"+target+"/decision";
  assert.equal((await post(targetPath,{action:"approve",role:"Driver"},adminProof)).status,409);
  assert.equal((await post(targetPath,{action:"approve",role:"admin"},adminProof)).status,400);
  assert.equal((await post("/employees/"+projected.membershipId+"/decision",{action:"approve",role:"Driver"},adminProof)).status,404);
  assert.equal((await post(targetPath,{action:"approve",role:"Driver"},driverProof)).status,403);
  const pendingProof=await issueEmailChallenge(challengeIssuer,{organizationId:restrictedAdmin.org,invitationId:issuedProjection.invitationId});
  assert.equal(pendingProof.ok,true);
  const verifyP=await post(verifyPath,{challengeId:pendingProof.challengeId,secret:pendingProof.secret});
  assert.equal(verifyP.status,200);
  await pool.query("GRANT SELECT(id) ON public.users TO fleet_master_c5_membership_ci");
  try{assert.equal((await post(targetPath,{action:"approve",role:"Driver"},adminProof)).status,503);}
  finally{await pool.query("REVOKE SELECT(id) ON public.users FROM fleet_master_c5_membership_ci");}
  assert.equal((await one(pool,"SELECT status FROM public.organization_memberships WHERE membership_id=$1",[target])).status,"pending");
  const approval=await post(targetPath,{action:"approve",role:"Driver"},adminProof);
  assert.equal(approval.status,200);
  const proposal=approval.body.decision.proposal;
  assert.equal(proposal.organizationId,restrictedAdmin.org);assert.equal(proposal.actorMembershipId,restrictedAdmin.member);assert.equal(proposal.targetMembershipId,target);assert.equal(proposal.nextStatus,"approved");
  assert.equal((await post(targetPath,{action:"approve",role:"Driver"},adminProof)).status,409);
  assert.deepEqual(await one(pool,"SELECT action,next_status,actor_membership_id FROM fmr_membership.decisions WHERE organization_id=$1 AND target_membership_id=$2",[restrictedAdmin.org,target]),{action:"approve",next_status:"approved",actor_membership_id:restrictedAdmin.member});
  const rejectedTarget=await seed("Driver",false,restrictedAdmin.org);
  await pool.query("UPDATE public.organization_memberships SET status='pending' WHERE membership_id=$1",[rejectedTarget.member]);
  assert.equal((await post("/employees/"+rejectedTarget.member+"/decision",{action:"reject"},adminProof)).status,200);
  assert.equal((await one(pool,"SELECT next_status FROM fmr_membership.decisions WHERE organization_id=$1 AND target_membership_id=$2",[restrictedAdmin.org,rejectedTarget.member])).next_status,"rejected");
  const activated=await post("/login",{email:newInvite.email,password:employeePassword,organizationId:restrictedAdmin.org});
  assert.equal(activated.status,200);assert.equal(activated.body.profile.membershipId,target);assert.equal(activated.body.profile.role,"Driver");
  const activatedCookie=activated.cookie[0].split(";")[0];
  assert.equal((await post("/logout",{},{cookie:activatedCookie,"x-fmr-session-version":activated.body.sessionVersion,"x-fmr-csrf":activated.body.csrfToken})).status,204);
  assert.equal((await one(pool,"SELECT count(*)::int n FROM public.user_sessions WHERE membership_id=$1 AND revocation_reason='user_logout'",[target])).n,1);
  console.log("ADM06D2C5_RESTRICTED_INVITATION_APPROVAL_VERIFIED"); 
  // Explicitly excluded phase-two operations fail closed even for an exact
  // privileged session when the newly configured restricted consumers exist.
  const deniedPaths=["/invitations/"+issuedProjection.invitationId+"/revoke","/invitations/"+issuedProjection.invitationId+"/renew","/invitations/acceptance","/employees/"+target+"/lifecycle"];
  for(const path of deniedPaths)assert.equal((await post(path,{},adminProof)).status,403);
  for(const path of ["/invitations","/invitations/acceptance","/employees/"+target+"/history/audit","/employees/"+target+"/lifecycle","/employees/"+target+"/lifecycle/operations/"+randomUUID()]){
   const status=await new Promise((resolve,reject)=>{
    const request=https.request(origin+"/api/tenant"+path,{method:"GET",family:4,ca:cert,timeout:10000,headers:{cookie:adminProof.cookie,"x-fmr-session-version":adminProof["x-fmr-session-version"]}},response=>{response.resume();resolve(response.statusCode);});
    request.on("error",reject);request.on("timeout",()=>request.destroy(Error("Excluded-route witness timeout")));request.end();
   });
   assert.equal(status,403);
  }
  console.log("ADM06D2C5_EXCLUDED_CONSUMERS_DENIED_VERIFIED");

  // The mounted HTTP and Chromium witnesses share the real direct-loopback
  // admission identity. Do not spend one scenario's budget on the other.
  // Observe expiry using PostgreSQL time before launching the browser, outside
  // its existing 270-second timeout. Never delete buckets, modify the policy,
  // change the admission HMAC key, or simulate another source IP here.
  const admissionSnapshot=()=>one(admission,`WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t)
    SELECT (SELECT count(*)::int FROM fmr_auth_admission.leases) AS leases,
      count(b.expires_at)::int AS active_buckets,
      coalesce(max(b.attempts) FILTER(WHERE b.kind='ip'),0)::int AS ip_attempts,
      coalesce(ceil(extract(epoch FROM (max(b.expires_at)-tick.t))*1000),0)::int AS remaining_ms
    FROM tick LEFT JOIN fmr_auth_admission.buckets b ON b.expires_at>tick.t
    GROUP BY tick.t`);
  const deadline=performance.now()+310000;
  let budget=await admissionSnapshot();
  console.log("ADM06D2C5_MOUNTED_ADMISSION_SNAPSHOT",JSON.stringify(budget));
  for(;;){
   assert.equal(budget.leases,0,"Outstanding admission lease at scenario boundary");
   assert.ok(Number.isInteger(budget.remaining_ms)&&budget.remaining_ms>=0&&budget.remaining_ms<=300000,
     "Unexpected admission expiration window");
   if(budget.active_buckets===0){assert.equal(budget.remaining_ms,0);break;}
   assert.ok(budget.remaining_ms>0&&performance.now()<deadline,"Admission window did not expire naturally");
   await new Promise(resolve=>setTimeout(resolve,Math.min(5000,budget.remaining_ms+50)));
   budget=await admissionSnapshot();
  }
  console.log("ADM06D2C5_ADMISSION_WINDOW_EXPIRED_VERIFIED");

  const fixture={origin,pin,options:enroll.options,candidate:{admin:{email:admin.email,password,organizationId:admin.org},
    driver:{email:driver.email,password:driverPassword,organizationId:driver.org},member:admin.member,foreignMember:driver.member,
    controllerAdmin:{email:controllerAdmin.email,password:controllerPassword,organizationId:controllerAdmin.org},controllerMember:controllerAdmin.member,controllerOptions:controllerEnroll.options,
    appAdmin:{email:appAdmin.email,password:appAdminPassword,organizationId:appAdmin.org},appAdminMember:appAdmin.member,appAdminOptions:appEnroll.options,appInvitation,appPendingEmployee,appInvitationFile,appVerificationFile,appInvitePassword,
    appDriver:{email:appDriver.email,password:appDriverPassword,organizationId:appDriver.org},appDriverMember:appDriver.member,appDriverNewPassword,appRecoveryFile,
    appFleet:{email:appFleet.email,password:appFleetPassword,organizationId:appFleet.org},appFleetMember:appFleet.member,appFleetOptions:appFleetEnroll.options,
    appFinance:{email:appFinance.email,password:appFinancePassword,organizationId:appFinance.org},appFinanceMember:appFinance.member,appFinanceOptions:appFinanceEnroll.options}};
  let appInviteId=null,appChallengeId=null,observerFailure=null;
  await new Promise((ok,fail)=>{
   const child=spawn("python3",[resolve(__dirname,"../../frontend/tests/browser/enrollment_workflow.py")],{env:{...env,FMR_ENROLLMENT_BROWSER_FIXTURE:JSON.stringify(fixture)},stdio:["ignore","pipe","pipe"]});
   let output="",error="";child.stdout.on("data",v=>{output+=v});child.stderr.on("data",v=>{error+=v});
   // Trusted synthetic mailbox: observe only the exact fixture's committed
   // invitation/outbox and registration; issue the distinct email proof with
   // the existing dedicated challenge issuer. No secret is exposed via HTTP.
   let observerWork=null;
   const observe=async()=>{
    if(appInviteId===null){
     const result=await pool.query("SELECT i.invitation_id,i.credential_digest,d.key_id,d.nonce,d.auth_tag,d.ciphertext FROM fmr_onboarding.invitations i JOIN fmr_onboarding.invitation_delivery d USING(organization_id,invitation_id) JOIN fmr_onboarding.c5_delivery_required q USING(organization_id,invitation_id) WHERE i.organization_id=$1 AND i.actor_membership_id=$2 AND i.email=$3",[appAdmin.org,appAdmin.member,appInvitation.email]);
     if(!result.rowCount)return;
     assert.equal(result.rowCount,1);
     const row=result.rows[0];
     const opened=openInvitationDelivery(invitationKey,invitationKeyId,{organizationId:appAdmin.org,invitationId:row.invitation_id},{version:1,keyId:row.key_id,nonce:row.nonce,tag:row.auth_tag,ciphertext:row.ciphertext});
     assert.equal(opened.email,appInvitation.email);assert.equal(invitationDigest(opened.secret),row.credential_digest);
     appInviteId=row.invitation_id;
     writeMailbox(appInvitationFile,{invitationId:appInviteId,secret:opened.secret});
    }else if(appChallengeId===null){
     const users=await pool.query("SELECT u.id FROM public.users u JOIN public.organization_memberships m ON m.user_id=u.id WHERE u.email=$1 AND u.status='pending' AND m.organization_id=$2 AND m.status='pending' AND m.employee_id=$3",[appInvitation.email,appAdmin.org,appInvitation.employeeId]);
     if(!users.rowCount)return;
     assert.equal(users.rowCount,1);
     const proof=await issueEmailChallenge(challengeIssuer,{organizationId:appAdmin.org,invitationId:appInviteId});
     assert.equal(proof.ok,true);assert.equal(proof.email,appInvitation.email);
     appChallengeId=proof.challengeId;writeMailbox(appVerificationFile,{challengeId:proof.challengeId,secret:proof.secret});
    }
   };
   const observer=setInterval(()=>{
    if(observerWork||appChallengeId!==null)return;
    observerWork=observe().catch(()=>{observerFailure=Error("Synthetic onboarding mailbox observer failed");child.kill("SIGKILL");}).finally(()=>{observerWork=null;});
   },250);
   const timer=setTimeout(()=>{observerFailure=Error("C5 browser timeout");child.kill("SIGKILL");},270000);
   child.once("error",e=>{clearTimeout(timer);clearInterval(observer);fail(e);});
   child.once("close",async code=>{
    clearTimeout(timer);clearInterval(observer);await observerWork;
    if(observerFailure)return fail(observerFailure);
    if(code===0&&["ADM06D2C5_BROWSER_APPLICATION_HTTP_PASSED","ADM06D2C5_CROSS_TAB_BROWSER_PASSED","ADM06D2C5_LIFECYCLE_BROWSER_PASSED","ADM06D2C5_PRIVILEGED_ROTATION_BROWSER_PASSED","ADM06D2C5_PRODUCT_APP_BROWSER_PASSED","ADM06D2C5_PRODUCT_APP_ALL_ROLES_RECOVERY_PASSED","ADM06D2C5_PRODUCT_APP_INVITED_REGISTRATION_PASSED"].every(marker=>output.split(/\r?\n/).includes(marker)))ok();
    else fail(Error("C5 Chromium verification failed: "+error.slice(-1500)));
   });
  });
  assert.equal(registered.size,5);
  assert.equal(await read(appDriverOldSession.credential),null);
  assert.ok(appInviteId&&appChallengeId);
  const appInvited=await one(pool,"SELECT u.id,u.password,u.status account,m.status membership,m.role,m.employee_id FROM public.users u JOIN public.organization_memberships m ON m.user_id=u.id WHERE u.email=$1 AND m.organization_id=$2",[appInvitation.email,appAdmin.org]);
  assert.equal(appInvited.account,"approved");assert.equal(appInvited.membership,"pending");assert.equal(appInvited.role,"Driver");assert.equal(appInvited.employee_id,appInvitation.employeeId);assert.equal(await bcrypt.compare(appInvitePassword,appInvited.password),true);
  assert.equal((await one(pool,"SELECT count(*)::int n FROM fmr_onboarding.identity_verifications WHERE proof_id=$1 AND user_id=$2",[appChallengeId,appInvited.id])).n,1);
  assert.equal((await one(pool,"SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[appInvited.id])).n,0);
  console.log("ADM06D2C5_PRODUCT_APP_INVITED_REGISTRATION_VERIFIED");
  assert.deepEqual(await one(pool,"SELECT action,next_status,actor_membership_id FROM fmr_membership.decisions WHERE organization_id=$1 AND target_membership_id=$2",[appAdmin.org,appPending.member]),{action:"approve",next_status:"approved",actor_membership_id:appAdmin.member});
  console.log("ADM06D2C5_PRODUCT_APP_ONBOARDING_BROWSER_VERIFIED");
  for(const user of [admin,controllerAdmin,driver,appAdmin,appDriver,appFleet,appFinance]){
   const rows=(await pool.query("SELECT credential_kind,revocation_reason,revoked_at,token_digest,created_at,session_version FROM public.user_sessions WHERE user_id=$1",[user.uid])).rows;
   assert.equal(rows.length,user===driver?3:user===controllerAdmin||user===appDriver?2:1);
   assert.equal(rows.filter(row=>row.revocation_reason==="user_logout").length,1);
   assert.equal(rows.filter(row=>row.revocation_reason==="password_reset").length,user===driver?2:user===appDriver?1:0);
   assert.equal(rows.filter(row=>row.revocation_reason==="session_rotated").length,user===controllerAdmin?1:0);
   if(user===controllerAdmin){
    const old=rows.find(row=>row.revocation_reason==="session_rotated"),next=rows.find(row=>row.revocation_reason==="user_logout");
    assert.equal(old.revoked_at.getTime(),next.created_at.getTime());assert.notEqual(old.session_version,next.session_version);assert.notDeepEqual(old.token_digest,next.token_digest);
   }
   for(const row of rows){assert.equal(row.credential_kind,"opaque_v1");assert.ok(row.revoked_at);assert.equal(row.token_digest.length,32);}
  }
  assert.equal((await one(admission,"SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).n,0);
  console.log("ADM06D2C5_BROWSER_ASSERTION_APPLICATION_LOGOUT_VERIFIED");
  console.log("ADM06D2C5_RECOVERY_KDF_BROWSER_REAUTH_VERIFIED");
  console.log("ADM06D2C5_COOKIE_CONTROLLER_BROWSER_VERIFIED");
  console.log("ADM06D2C5_CROSS_TAB_BROWSER_VERIFIED");
  console.log("ADM06D2C5_LIFECYCLE_BROWSER_VERIFIED");
  console.log("ADM06D2C5_PRIVILEGED_ROTATION_BROWSER_VERIFIED");
  console.log("ADM06D2C5_PRODUCT_APP_BROWSER_VERIFIED");
  console.log("ADM06D2C5_PRODUCT_APP_ALL_ROLES_RECOVERY_VERIFIED");
 }finally{
  if(server?.listening)await new Promise(ok=>server.close(ok));
  rmSync(dir,{recursive:true,force:true});
  await Promise.all([issuer.end(),claim.end(),finalizer.end(),reconciliation.end(),admission.end(),recovery.end(),registrationPool.end(),verificationPool.end(),challengeIssuer.end(),invitationExecutor.end(),membershipExecutor.end()]);
 }
}
async function main(){
  assert.ok(/^\d+$/.test(systemId));
  assert.equal((await one(pool,"SELECT system_identifier::text AS id FROM pg_control_system()")).id,systemId);
  assert.equal((await one(runtime,"SELECT current_database() AS name, session_user AS role")).role,"fleet_master_c5_runtime_ci");
  assert.equal(candidateEnabled(),true);
  const oldNodeEnv=env.NODE_ENV;
  env.NODE_ENV="production";
  try{assert.throws(candidateEnabled,/Invalid disposable/);}finally{if(oldNodeEnv===undefined)delete env.NODE_ENV;else env.NODE_ENV=oldNodeEnv;}
  // A valid Driver remains usable. Password-only privileged requests cannot
  // rotate that source or return a session, even for the same account.
  const driver=await seed("Driver"),issued=await issue(driver);
  assert.ok(issued);assert.equal(issued.session.role,"Driver");
  assert.equal((await read(issued.credential)).role,"Driver");
  assert.equal(await issue(driver,{verifiedPasswordHash:"wrong"}),null);
  assert.equal(await issue(driver,{mode:"legacy",organizationId:null}),null);
  assert.equal(await read(issued.credential,{mode:"legacy"}),null);
  const privilegedOrg=(await one(pool,"INSERT INTO public.organizations(display_name,slug,status) VALUES('C5 switch',$1,'active') RETURNING organization_id",[randomUUID()])).organization_id;
  await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[privilegedOrg,driver.uid,randomUUID()]);
  assert.equal(await issue(driver,{organizationId:privilegedOrg,previousCredential:issued.credential,previousVersion:issued.session.sessionVersion}),null);
  assert.ok(await read(issued.credential));
  for(const role of roles.slice(0,3)){
    const f=await seed(role);
    assert.equal(await issue(f),null);
    await assert.rejects(runtime.query(insert,[f.sid,f.uid,f.org,f.member,f.digest,f.version]),{code:"P4095"});
  }
  await assert.rejects(runtime.query("INSERT INTO public.user_sessions(id,user_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '8 hours')",[randomUUID(),driver.uid]),{code:"P4095"});
  assert.equal((await login({email:driver.email,password:"inert"})).status,401);
  assert.equal((await tenantLogin({email:driver.email,password:"inert",organizationId:driver.org})).status,401);
  const never={query(){throw Error("Legacy query must not run");}};
  assert.equal(await createOrganizationSession(never,{verifiedUserId:driver.uid,organizationId:driver.org}),null);
  const identity={userId:driver.uid,sid:issued.session.sid};
  assert.equal(await resolveOrganizationContext(never,identity,driver.org),null);
  const token=jwt.sign({...identity,organizationId:driver.org},"synthetic",{algorithm:"HS256",audience:"fleet-master-tenant",issuer:"fleet-master",expiresIn:"8h"});
  assert.equal(verifyTenantToken(token,"synthetic"),null);
  const resp={status(code){this.code=code;return this;},json(){return this;}};
  await authenticateUser({headers:{authorization:"Bearer "+token}},resp,()=>assert.fail("Legacy JWT accepted"));assert.equal(resp.code,401);
  authorizeRoles("admin")({user:{role:"admin"}},resp,()=>assert.fail("Legacy role accepted"));assert.equal(resp.code,403);
  assert.equal((await one(pool,"SELECT count(*)::int AS n FROM public.user_sessions WHERE credential_kind='legacy_jwt' AND revoked_at IS NULL")).n,0);
  console.log("ADM06D2C5_PASSWORD_AND_LEGACY_ISSUANCE_DENIED_VERIFIED");

  // Driver promotion cannot reinterpret a password-only session as MFA.
  const dg=await preflight(issued.credential,issued.session.sessionVersion);
  assert.ok(dg.next);
  await pool.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[driver.member]);
  assert.equal(await read(issued.credential),null);
  assert.equal((await preflight(issued.credential,issued.session.sessionVersion)).next,false);
  await assert.rejects(business(dg.access,()=>assert.fail("Promoted Driver authorized")),TenantAccessDenied);
  console.log("ADM06D2C5_UNASSURED_PROMOTION_DENIED_VERIFIED");

  // C4 finalization uses synthetic trusted evidence, not a browser proof.
  // The resulting exact opaque credential must pass real request/transaction
  // boundary for every privileged role; verify real RLS and committed effects.
  const foreignId=await vehicle(privilegedOrg);
  for(const role of roles.slice(0,3)){
    const f=await seed(role,true),ownId=await vehicle(f.org);
    const session=await read(f.credential);
    assert.equal(session.role,role);assert.equal(session.sid,f.sid);assert.equal(session.sessionVersion,f.version);
    assert.equal(await read(f.credential,{expectedVersion:randomUUID()}),null);
    assert.equal((await preflight(f.credential,f.version,{csrf:false})).next,false);
    assert.equal((await preflight(f.credential,randomUUID())).next,false);
    assert.equal((await preflight(f.credential,f.version,{allowed:["Driver"]})).next,false);
    const g=await preflight(f.credential,f.version,{method:"GET"});
    assert.ok(g.next);assert.equal(JSON.stringify(g.access).includes(f.credential),false);
    await business(g.access,async(client,context)=>{
      assert.equal(context.role,role);
      assert.deepEqual((await client.query("SELECT vehicle_id FROM public.vehicles WHERE vehicle_id=ANY($1::int[]) ORDER BY vehicle_id",[[ownId,foreignId]])).rows,[{vehicle_id:ownId}]);
    },"read");
    await assert.rejects(business(g.access,()=>assert.fail("Grant replay"),"read"),TenantAccessDenied);
    if(role==="Fleet Manager"){
      const w=await preflight(f.credential,f.version);assert.ok(w.next);
      await business(w.access,async(client,context)=>{
        assert.equal((await client.query("UPDATE public.vehicles SET make='Foreign denied' WHERE vehicle_id=$1",[foreignId])).rowCount,0);
        assert.equal((await client.query("UPDATE public.vehicles SET make='Committed' WHERE vehicle_id=$1 AND organization_id=$2",[ownId,context.organizationId])).rowCount,1);
      });
      assert.equal((await one(pool,"SELECT make FROM public.vehicles WHERE vehicle_id=$1",[ownId])).make,"Committed");
      assert.equal((await one(pool,"SELECT make FROM public.vehicles WHERE vehicle_id=$1",[foreignId])).make,"Synthetic");
      // Inject a same-transaction invalidation after actual business SQL.
      // Fixture-owned trigger cannot be called by a runtime login and is
      // removed in finally. Both the effect and invalidation must roll back.
      assert.match(f.sid,/^[a-f0-9-]{36}$/);
      assert.ok(Number.isInteger(ownId)&&ownId>0);
      await pool.query(`CREATE FUNCTION fmr_mfa.c5_test_revoke_vehicle() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
        BEGIN
          IF current_database()<>'fleet_master_assignment_test' THEN RAISE EXCEPTION 'Disposable test only'; END IF;
          IF NEW.vehicle_id=${ownId} AND NEW.make='Invalidate C5' THEN
            UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id='${f.sid}'::uuid;
          END IF;
          RETURN NEW;
        END $fn$;
        REVOKE ALL ON FUNCTION fmr_mfa.c5_test_revoke_vehicle() FROM PUBLIC;
        CREATE TRIGGER c5_test_revoke_vehicle AFTER UPDATE ON public.vehicles
          FOR EACH ROW EXECUTE FUNCTION fmr_mfa.c5_test_revoke_vehicle();`);
      try{
        const w2=await preflight(f.credential,f.version);assert.ok(w2.next);
        await assert.rejects(business(w2.access,async(client)=>{
          assert.equal((await client.query("UPDATE public.vehicles SET make='Invalidate C5' WHERE vehicle_id=$1",[ownId])).rowCount,1);
        }),TenantAccessDenied);
        assert.equal((await one(pool,"SELECT make FROM public.vehicles WHERE vehicle_id=$1",[ownId])).make,"Committed");
        assert.ok(await read(f.credential));
        console.log("ADM06D2C5_ACTUAL_POST_EFFECT_RECHECK_ROLLBACK_VERIFIED");
      }finally{
        await pool.query("DROP TRIGGER c5_test_revoke_vehicle ON public.vehicles; DROP FUNCTION fmr_mfa.c5_test_revoke_vehicle()");
      }
    }
    const stale=await preflight(f.credential,f.version);assert.ok(stale.next);
    // Authority ABA after preflight cannot grant a business effect.
    await pool.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[f.member]);
    await pool.query("UPDATE public.organization_memberships SET role=$1 WHERE membership_id=$2",[role,f.member]);
    assert.equal(await read(f.credential),null);
    await assert.rejects(business(stale.access,()=>assert.fail("Restored authority granted")),TenantAccessDenied);
    assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:f.credential,expectedVersion:f.version}),true);
  }
  console.log("ADM06D2C5_ASSURED_ACTUAL_TRANSACTION_RLS_VERIFIED");
  console.log("ADM06D2C5_CREDENTIAL_CSRF_REPLAY_AUTHORITY_DENIAL_VERIFIED");
  await assert.rejects(runtime.query("SELECT * FROM fmr_mfa.preauth_session_assurance"),{code:"42501"});
  await assert.rejects(runtime.query("SELECT * FROM fmr_mfa.c5_transaction_witness"),{code:"42501"});
  console.log("ADM06D2C5_PRIVATE_DATA_BOUNDARY_VERIFIED");
  await verifyMountedVehicleRoutes();
  await verifyCandidateBrowser();
}
main().catch(e=>{console.error("C5 enforcement witness failed:",e.stack);process.exitCode=1;})
  .finally(()=>Promise.all([runtime.end(),pool.end()]));

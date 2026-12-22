"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes,randomUUID}=require("node:crypto");
const {spawn}=require("node:child_process");
const path=require("node:path");
test("real Chromium tenant workflow persists records and isolates organizations",async()=>{
 assert.equal(process.env.RUN_TENANT_BROWSER_INTEGRATION,"1");
 assert.ok(!process.env.DATABASE_URL);
 assert.ok(["localhost","127.0.0.1","::1"].includes(process.env.db_host));
 assert.equal(process.env.DB_HOST??process.env.db_host,process.env.db_host);
 assert.equal(process.env.DB_NAME,"fleet_master_assignment_test");
 assert.equal(process.env.db_name,"fleet_master_assignment_test");
 process.env.JWT_SECRET=randomBytes(48).toString("hex");
 process.env.TENANT_ONLY_MODE="true";process.env.SERVE_FRONTEND="true";
 process.env.PRODUCT03D_INTEGRATION="true";process.env.ADM04B_INTEGRATION="true";process.env.ADM05B_INTEGRATION="true";
 process.env.TEST_MEMBERSHIP_EXECUTOR_PASSWORD="ci_only_membership_executor";
 process.env.ONB04_INTEGRATION="true";process.env.ONB05_INTEGRATION="true";process.env.ONB06_REGISTRATION_INTEGRATION="true";process.env.ONB07_VERIFICATION_INTEGRATION="true";process.env.ONB08_RENEWAL_INTEGRATION="true";
 assert.ok(process.env.TEST_TENANT_RUNTIME_PASSWORD,"Dedicated test runtime password required");
 const {Pool}=require("pg");
 const pool=new Pool({host:process.env.db_host,port:Number(process.env.db_port||5432),database:process.env.db_name,user:process.env.db_user,password:process.env.db_password});
 process.env.DB_USER="fleet_master_runtime";process.env.DB_PASSWORD=process.env.TEST_TENANT_RUNTIME_PASSWORD;
 const runtimePool=require("../src/config/database.js"),bcrypt=require("bcryptjs");
 const orgs=[],users=[];let server,app,verified=false,newAccountEmail,verificationEmail,challengeIssuer,renewalEmail,deliveryWorker;
 const tag=randomBytes(8).toString("hex"),password=randomBytes(24).toString("hex");
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,"fleet_master_assignment_test");verified=true;
  assert.equal((await runtimePool.query("SELECT session_user AS name")).rows[0].name,"fleet_master_runtime");
  await assert.rejects(runtimePool.query("SELECT * FROM public.vehicles"),e=>e.code==="42501");
  await assert.rejects(runtimePool.query("CREATE TABLE public.forbidden_runtime_probe(id int)"),e=>e.code==="42501");
  app=require("../src/app.js");
  server=app.listen(0,"127.0.0.1");await new Promise((resolve,reject)=>{server.once("listening",resolve);server.once("error",reject);});
  const origin="http://127.0.0.1:"+server.address().port;
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Browser fixture',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  const a=await org("a"),b=await org("b"),hash=await bcrypt.hash(password,10);
  async function member(o,suffix,role,firstname="Synthetic Browser Employee",status="approved"){
   const email=tag+"-"+suffix+"@example.invalid";
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status,firstname,lastname) VALUES ($1,$2,$3,'admin','approved',$4,'Long Name For Wrapping') RETURNING id",[email,hash,tag+"-"+suffix,firstname])).rows[0].id;users.push(user);
   const membershipId=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,$5) RETURNING membership_id",[o,user,suffix,role,status])).rows[0].membership_id;
   return {email,organizationId:o,membershipId,userId:user};
  }
  const fixture={origin,password,plate:"B"+tag,purpose:"Browser journey "+tag,receipt:"Receipt-"+tag,payment:"Payment-"+tag,today:(await pool.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS day")).rows[0].day,admin:await member(a,"admin","admin"),fleet:await member(a,"fleet","Fleet Manager"),driver:await member(a,"driver","Driver"),finance:await member(a,"finance","Finance Manager"),foreign:await member(b,"foreign","Fleet Manager")};
  for(let i=1;i<=16;i++){const record=await member(a,"directory-"+String(i).padStart(2,"0"),"Finance Manager",i===16?"Synthetic Directory Search":undefined);if(i===16)fixture.directoryTarget=record;}
  fixture.foreignAdmin=await member(b,"peer-admin","admin");
  fixture.pendingApprove=await member(a,"pending-approval",null,"Pending Approval","pending");
  fixture.pendingReject=await member(a,"pending-rejection",null,"Pending Rejection","pending");
  fixture.pendingUnknown=await member(a,"pending-unknown",null,"Pending Unknown","pending");
  fixture.pendingPeer=await member(b,"pending-peer",null,"Pending Peer","pending");
  fixture.deactivated=await member(a,"inactive-employee","Driver","Inactive Employee","deactivated");
  const c=await org("accept-target");
  fixture.invitationAdmin=await member(c,"accept-admin","admin");
  // Actual HTTP boundary checks with independently obtained sessions.
  async function login(record){const response=await fetch(origin+"/api/tenant/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:record.email,password,organizationId:record.organizationId})});assert.equal(response.status,200);return (await response.json()).token;}
  const adminToken=await login(fixture.admin),fleetToken=await login(fixture.fleet),peerToken=await login(fixture.foreignAdmin);
  async function get(path,token,expected=200){
   const response=await fetch(origin+"/api/tenant"+path,{headers:token?{Authorization:"Bearer "+token}:{}});
   assert.equal(response.status,expected,path);assert.equal(response.headers.get("cache-control"),"no-store");return response.json();
  }
  await get("/invitations",fleetToken,403);
  await get("/invitations",null,401);
  await get("/invitations?organizationId="+b,adminToken,400);
  assert.deepEqual((await get("/invitations",peerToken)).invitation.rows,[]);
  renewalEmail=tag+"-browser-renew@example.invalid";
  const expiredInvite=await require("../src/modules/accounts/tenant-invitation-issue.cjs").issueTenantInvitation(app.locals.invitationExecutor,process.env.JWT_SECRET,adminToken,{email:renewalEmail,employeeId:"browser-expired",role:"Driver"});
  assert.equal(expiredInvite.ok,true);
  await pool.query("UPDATE fmr_onboarding.invitations SET issued_at=statement_timestamp()-interval '25 hours',expires_at=statement_timestamp()-interval '1 hour' WHERE invitation_id=$1",[expiredInvite.invitationId]);
  const deniedRenewal=await fetch(origin+"/api/tenant/invitations/"+expiredInvite.invitationId+"/renew",{method:"POST",headers:{Authorization:"Bearer "+peerToken,"Content-Type":"application/json"},body:"{}"});
  assert.equal(deniedRenewal.status,409);
  const targetAdminToken=await login(fixture.invitationAdmin);
  const created=await require("../src/modules/accounts/tenant-invitation-issue.cjs").issueTenantInvitation(app.locals.invitationExecutor,process.env.JWT_SECRET,targetAdminToken,{email:fixture.foreign.email,employeeId:"browser-acceptance",role:"Driver"});
  assert.equal(created.ok,true);
  newAccountEmail=tag+"-browser-register@example.invalid";
  const newInvitation=await require("../src/modules/accounts/tenant-invitation-issue.cjs").issueTenantInvitation(app.locals.invitationExecutor,process.env.JWT_SECRET,targetAdminToken,{email:newAccountEmail,employeeId:"browser-register",role:"Driver"});
  assert.equal(newInvitation.ok,true);
  fixture.registration={invitationId:newInvitation.invitationId,secret:newInvitation.secret};
  verificationEmail=tag+"-browser-verify@example.invalid";
  const vi=await require("../src/modules/accounts/tenant-invitation-issue.cjs").issueTenantInvitation(app.locals.invitationExecutor,process.env.JWT_SECRET,targetAdminToken,{email:verificationEmail,employeeId:"browser-verify",role:"Driver"});
  assert.equal(vi.ok,true);
  const vr=await require("../src/modules/accounts/tenant-invitation-register.cjs").registerInvitedEmployee(app.locals.invitationRegistrationExecutor,{invitationId:vi.invitationId,secret:vi.secret,firstname:"Verify",lastname:"Employee",password});
  assert.equal(vr.ok,true);
  challengeIssuer=new Pool({host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_email_challenge_issuer",password:"ci_only_email_challenge_issuer",ssl:false,max:1,connectionTimeoutMillis:3000});
  // Trusted test harness, not an HTTP issuance endpoint or a real mailbox.
  const challenge=await require("../src/modules/accounts/tenant-email-challenge.cjs").issueEmailChallenge(challengeIssuer,{organizationId:c,invitationId:vi.invitationId});
  assert.equal(challenge.ok,true);
  fixture.verification={challengeId:challenge.challengeId,secret:challenge.secret};
  const verificationUrl=origin+"/api/tenant/onboarding/verification";
  assert.equal((await fetch(verificationUrl)).status,200);
  const verificationPage=await fetch(origin+"/verify-account",{headers:{Accept:"text/html"}});
  assert.equal(verificationPage.status,200);assert.ok(verificationPage.headers.get("content-type").includes("text/html"));assert.equal(verificationPage.headers.get("cache-control"),"no-store");
  const crossOrigin=await fetch(verificationUrl,{method:"POST",headers:{"Content-Type":"application/json","Origin":"https://untrusted.invalid"},body:JSON.stringify(fixture.verification)});
  assert.equal(crossOrigin.status,403);
  process.env.ONB07_VERIFICATION_INTEGRATION="false";
  try{assert.equal((await fetch(verificationUrl)).status,404);}finally{process.env.ONB07_VERIFICATION_INTEGRATION="true";}
  const registrationUrl=origin+"/api/tenant/onboarding/registration";
  const capability=await fetch(registrationUrl);
  assert.equal(capability.status,200);assert.equal(capability.headers.get("cache-control"),"no-store");
  const probe=await fetch(registrationUrl,{method:"POST",headers:{"Content-Type":"application/json","Origin":"https://untrusted.invalid"},body:JSON.stringify({})});
  assert.equal(probe.status,403);
  process.env.ONB06_REGISTRATION_INTEGRATION="false";
  try{assert.equal((await fetch(registrationUrl)).status,404);}finally{process.env.ONB06_REGISTRATION_INTEGRATION="true";}
  // Synthetic one-time credential is passed only to the disposable browser fixture.
  fixture.acceptance={invitationId:created.invitationId,secret:created.secret};
  assert.deepEqual(await get("/invitations/acceptance",fleetToken),{success:true,available:true});
  await get("/invitations/acceptance",null,401);
  async function acceptHttp(token,body,expected){
   const response=await fetch(origin+"/api/tenant/invitations/acceptance",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
   assert.equal(response.status,expected);assert.equal(response.headers.get("cache-control"),"no-store");return response.json();
  }
  await acceptHttp(null,fixture.acceptance,401);
  await acceptHttp(fleetToken,fixture.acceptance,403);
  await acceptHttp(peerToken,{...fixture.acceptance,organizationId:c},403);
  process.env.ONB05_INTEGRATION="false";
  try{await get("/invitations/acceptance",fleetToken,404);await acceptHttp(fleetToken,fixture.acceptance,404);}finally{process.env.ONB05_INTEGRATION="true";}
  // Independent owner-side aggregate is the oracle, never the HTTP count.
  async function expectedSummary(organizationId){
   const {rows}=await pool.query("SELECT status,count(*)::text AS n FROM public.organization_memberships WHERE organization_id=$1 GROUP BY status",[organizationId]);
   const counts={organizationId,total:"0",pending:"0",approved:"0",deactivated:"0",rejected:"0"};
   for(const row of rows){assert.ok(Object.hasOwn(counts,row.status));counts[row.status]=row.n;counts.total=String(BigInt(counts.total)+BigInt(row.n));}
   return counts;
  }
  async function checkSummary(token,organizationId,path="/employees/summary"){
   assert.deepEqual(await get(path,token),{success:true,summary:await expectedSummary(organizationId)});
  }
  await checkSummary(adminToken,a);
  await checkSummary(peerToken,b,"/employees/summary?organizationId="+a);
  await get("/employees/summary",null,401);
  await get("/employees/summary",fleetToken,403);
  await get("/employees?status=pending",fleetToken,403);
  for(const query of ["status=all","status=","status=approved&status=pending","status=Approved"]) {
   await get("/employees?"+query,adminToken,400);
  }
  for(const status of ["pending","approved","deactivated","rejected"]){
   let after="0",ids=[];
   do{
    const result=await get("/employees?limit=2&status="+status+"&after="+after,adminToken);
    assert.ok(result.employees.length<=2);
    assert.ok(result.employees.every(row=>row.status===status&&BigInt(row.membership_id)>BigInt(after)));
    ids.push(...result.employees.map(row=>row.membership_id));after=result.nextCursor;
   }while(after!==null);
   const expected=(await pool.query("SELECT membership_id::text AS id FROM public.organization_memberships WHERE organization_id=$1 AND status=$2 ORDER BY membership_id",[a,status])).rows.map(row=>row.id);
   assert.deepEqual(ids,expected);
  }
  assert.equal((await get("/employees?status=pending&search=directory-16",adminToken)).employees.length,0);
  assert.equal((await get("/employees?status=approved&search=directory-16",adminToken)).employees[0].membership_id,fixture.directoryTarget.membershipId);
  assert.equal((await get("/employees?status=pending&search=pending-approval&organizationId="+a,peerToken)).employees.length,0);
  console.log("ADM03_EMPLOYEE_SUMMARY_HTTP_VERIFIED");
  async function post(id,body,token,expected){
   const response=await fetch(origin+"/api/tenant/employees/"+id+"/decision",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
   assert.equal(response.status,expected);assert.equal(response.headers.get("cache-control"),"no-store");return response.json();
  }
  await post(fixture.pendingApprove.membershipId,{action:"approve",role:"Driver"},null,401);
  await post(fixture.pendingApprove.membershipId,{action:"approve",role:"admin"},adminToken,400);
  await post(fixture.pendingApprove.membershipId,{action:"approve",role:"Driver",organizationId:b},adminToken,400);
  await post(fixture.pendingApprove.membershipId,{action:"reject"},fleetToken,403);
  await post(fixture.pendingApprove.membershipId,{action:"reject"},peerToken,404);
  assert.deepEqual(await post(fixture.pendingPeer.membershipId,{action:"reject"},adminToken,404),await post("9223372036854775807",{action:"reject"},adminToken,404));
  await post(fixture.admin.membershipId,{action:"reject"},adminToken,403);
  await post(fixture.driver.membershipId,{action:"reject"},adminToken,409);
  await post("01",{action:"reject"},adminToken,400);
  const untouched=(await pool.query("SELECT count(*)::int AS n FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[])",[orgs])).rows[0].n;
  assert.equal(untouched,0);
  console.log("PRODUCT03D_MEMBERSHIP_HTTP_DENIALS_VERIFIED");
  const lifePath=id=>"/employees/"+id+"/lifecycle";
  const lifePost=async(id,body,token,status)=>{
   const response=await fetch(origin+"/api/tenant"+lifePath(id),{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
   assert.equal(response.status,status);assert.equal(response.headers.get("cache-control"),"no-store");return response.json();
  };
  const lifeBody={action:"deactivate",expectedVersion:"0",operationId:randomUUID()};
  const target=fixture.directoryTarget.membershipId;
  const targetToken=await login(fixture.directoryTarget);
  assert.equal((await get(lifePath(target),adminToken)).lifecycle.version,"0");
  await get(lifePath(target),null,401);await get(lifePath(target),fleetToken,403);await get(lifePath(target),peerToken,404);
  await lifePost(target,lifeBody,null,401);await lifePost(target,lifeBody,fleetToken,403);await lifePost(target,lifeBody,peerToken,404);
  await lifePost(fixture.admin.membershipId,lifeBody,adminToken,403);
  for(const body of [{...lifeBody,organizationId:b},{...lifeBody,expectedVersion:0},{...lifeBody,operationId:"not-a-uuid"},{...lifeBody,action:"delete"},{...lifeBody,expectedVersion:"01"}])await lifePost(target,body,adminToken,400);
  const lifecycleSnapshot=async()=>({
   memberships:(await pool.query("SELECT * FROM public.organization_memberships WHERE organization_id=ANY($1::bigint[]) ORDER BY membership_id",[orgs])).rows,
   targetSessions:(await pool.query("SELECT * FROM public.user_sessions WHERE organization_id=$1 AND membership_id=$2 ORDER BY id",[a,target])).rows,
   events:(await pool.query("SELECT * FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[]) ORDER BY organization_id,target_membership_id,version",[orgs])).rows
  });
  const versionBefore=await lifecycleSnapshot();
  for(const action of ["deactivate","reactivate"]){
   for(const expectedVersion of ["abc","NaN",""," ","-1","-0","+1","01","00","1.0","1e3","0x10","0b1"," 1","1 ","1\n","\t1","١","9223372036854775807","9223372036854775808","9".repeat(1000),0,1,-1,null,undefined,{},["0"],true]){
    assert.deepEqual(await lifePost(target,{...lifeBody,action,expectedVersion},adminToken,400),{success:false,code:"INVALID_MEMBERSHIP_LIFECYCLE"});
   }
  }
  assert.deepEqual(await lifecycleSnapshot(),versionBefore);
  console.log("ADM04B_VERSION_VALIDATION_HTTP_DATABASE_VERIFIED");
  await lifePost(target,{...lifeBody,expectedVersion:"1"},adminToken,409);
  await get(lifePath(target)+"?organizationId="+b,adminToken,400);
  await get(lifePath(target)+"/operations/"+lifeBody.operationId,adminToken,404);
  // Mounted route must fail closed when the extra integration flag is disabled.
  process.env.ADM04B_INTEGRATION="false";
  try{await get(lifePath(target),adminToken,404);await lifePost(target,lifeBody,adminToken,404);
   assert.equal((await get("/employees/"+target,adminToken)).membershipLifecycleEnabled,undefined);
  }finally{process.env.ADM04B_INTEGRATION="true";}
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[])",[orgs])).rows[0].n,0);
  console.log("ADM04B_LIFECYCLE_HTTP_DENIALS_VERIFIED");
  const historyPath=(id,kind,query="")=>"/employees/"+id+"/history/"+kind+query;
  for(const kind of ["assignments","trips","audit"]){
   const p=historyPath(fixture.driver.membershipId,kind);
   await get(p,null,401);await get(p,fleetToken,403);
   assert.deepEqual(await get(p,peerToken,404),await get(historyPath("9223372036854775807",kind),peerToken,404));
   await get(p+"?organizationId="+b,adminToken,400);
   await get(p+"?after=abc",adminToken,400);await get(p+"?after=01",adminToken,400);
   await get(p+"?after=9223372036854775808",adminToken,400);await get(p+"?limit=0",adminToken,400);
   await get(p+"?limit=101",adminToken,400);await get(p+"?limit=1&limit=2",adminToken,400);
   const r=await get(historyPath(fixture.deactivated.membershipId,kind),adminToken);
   assert.deepEqual(r,{success:true,history:{ok:true,organizationId:a,targetMembershipId:fixture.deactivated.membershipId,kind,rows:[],nextCursor:null}});
  }
  await get(historyPath(target,"unknown"),adminToken,400);
  process.env.ADM05B_INTEGRATION="false";
  try{await get(historyPath(target,"audit"),adminToken,404);assert.equal((await get("/employees/"+target,adminToken)).employeeHistoryEnabled,undefined);}
  finally{process.env.ADM05B_INTEGRATION="true";}
  assert.equal((await get("/employees/"+target,adminToken)).employeeHistoryEnabled,true);
  console.log("ADM05B_HISTORY_HTTP_DENIALS_VERIFIED");
  await new Promise((resolve,reject)=>{
   const child=spawn("python3",[path.resolve(__dirname,"../../frontend/tests/browser/tenant_workflow.py")],{env:Object.fromEntries([...Object.entries(process.env).filter(([key])=>!["db_password","DB_PASSWORD","TEST_TENANT_RUNTIME_PASSWORD","TEST_MEMBERSHIP_EXECUTOR_PASSWORD","JWT_SECRET"].includes(key)),["FMR_BROWSER_FIXTURE",JSON.stringify(fixture)]]),stdio:["ignore","pipe","inherit"]});
   let passed=false,responsive=false,directory=false,details=false,decisions=false,overview=false,lifecycle=false,history=false,historyRecovery=false,output="";
   child.stdout.on("data",chunk=>{output+=chunk.toString();if(output.includes("TENANT_BROWSER_WORKFLOW_PASSED"))passed=true;if(output.includes("TENANT_RESPONSIVE_CHECKS_PASSED 36"))responsive=true;if(output.includes("PRODUCT01_EMPLOYEE_BROWSER_PASSED"))directory=true;if(output.includes("PRODUCT02_EMPLOYEE_BROWSER_PASSED"))details=true;if(output.includes("PRODUCT03D_MEMBERSHIP_BROWSER_PASSED"))decisions=true;if(output.includes("ADM03_OVERVIEW_BROWSER_PASSED"))overview=true;if(output.includes("ADM04B_LIFECYCLE_BROWSER_PASSED"))lifecycle=true;if(output.includes("ADM05B_HISTORY_BROWSER_PASSED"))history=true;if(output.includes("ADM05B_HISTORY_PAGINATION_RECOVERY_PASSED"))historyRecovery=true;});
   const timer=setTimeout(()=>child.kill("SIGKILL"),420000);
   child.once("error",e=>{clearTimeout(timer);reject(e);});
   child.once("close",code=>{clearTimeout(timer);if(code===0&&passed&&responsive&&directory&&details&&decisions&&overview&&lifecycle&&history&&historyRecovery){console.log("ADM05B_HISTORY_PAGINATION_RECOVERY_VERIFIED");console.log("ADM05B_HISTORY_BROWSER_VERIFIED");console.log("ADM04B_LIFECYCLE_BROWSER_VERIFIED");console.log("ADM03_OVERVIEW_BROWSER_VERIFIED");console.log("PRODUCT02_EMPLOYEE_BROWSER_VERIFIED");console.log("PRODUCT01_EMPLOYEE_BROWSER_VERIFIED");console.log("TENANT_RESPONSIVE_CHECKS_VERIFIED 36");resolve();}else reject(Error("Real browser workflow failed (exit "+code+")"));});
  });
  const {rows:[trip]}=await pool.query("SELECT trip_id,status,organization_id::text AS organization_id FROM public.trips WHERE organization_id=$1 AND purpose=$2",[a,fixture.purpose]);
  assert.equal(trip.status,"completed");assert.equal(trip.organization_id,a);
  assert.equal((await pool.query("SELECT current_odometer FROM public.vehicles WHERE organization_id=$1 AND plate_number=$2",[a,fixture.plate])).rows[0].current_odometer,20);
  assert.deepEqual((await pool.query("SELECT p.amount,e.funding_mode,e.status FROM public.trip_expense_payments p JOIN public.trip_expense_requests e ON e.expense_id=p.expense_id WHERE p.organization_id=$1 AND p.trip_id=$2",[a,trip.trip_id])).rows,[{amount:"5000.00",funding_mode:"reimbursement",status:"approved"}]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.trips WHERE organization_id=$1",[b])).rows[0].n,0);
  const membershipRows=(await pool.query("SELECT membership_id::text,organization_id::text,status,role FROM public.organization_memberships WHERE membership_id=ANY($1::bigint[]) ORDER BY membership_id",[ [fixture.pendingApprove.membershipId,fixture.pendingReject.membershipId,fixture.pendingUnknown.membershipId,fixture.pendingPeer.membershipId] ])).rows;
  assert.deepEqual(membershipRows,[
   {membership_id:fixture.pendingApprove.membershipId,organization_id:a,status:"approved",role:"Driver"},
   {membership_id:fixture.pendingReject.membershipId,organization_id:a,status:"rejected",role:null},
   {membership_id:fixture.pendingUnknown.membershipId,organization_id:a,status:"pending",role:null},
   {membership_id:fixture.pendingPeer.membershipId,organization_id:b,status:"pending",role:null}
  ]);
  const decisions=(await pool.query("SELECT target_membership_id::text,actor_membership_id::text,action,previous_status,next_status,next_role FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[]) ORDER BY target_membership_id",[orgs])).rows;
  assert.deepEqual(decisions,[
   {target_membership_id:fixture.pendingApprove.membershipId,actor_membership_id:fixture.admin.membershipId,action:"approve",previous_status:"pending",next_status:"approved",next_role:"Driver"},
   {target_membership_id:fixture.pendingReject.membershipId,actor_membership_id:fixture.admin.membershipId,action:"reject",previous_status:"pending",next_status:"rejected",next_role:null}
  ]);
  assert.deepEqual((await pool.query("SELECT status,role FROM public.users WHERE id=ANY($1::int[]) ORDER BY id",[[fixture.pendingApprove.userId,fixture.pendingReject.userId,fixture.pendingUnknown.userId,fixture.pendingPeer.userId]])).rows,Array.from({length:4},()=>({status:"approved",role:"admin"})));
  await post(fixture.pendingApprove.membershipId,{action:"reject"},adminToken,409);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[])",[orgs])).rows[0].n,2);
  await checkSummary(adminToken,a);await checkSummary(peerToken,b);
  const lifecycleEvents=(await pool.query("SELECT organization_id::text,target_membership_id::text,actor_membership_id::text,version::text,action,previous_status,next_status,role,revoked_sessions::text,operation_id::text FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[]) ORDER BY target_membership_id,version",[orgs])).rows;
  const directoryEvents=lifecycleEvents.filter(e=>e.target_membership_id===target);
  const driverEvents=lifecycleEvents.filter(e=>e.target_membership_id===fixture.driver.membershipId);
  assert.equal(lifecycleEvents.length,4);assert.equal(directoryEvents.length,2);assert.equal(driverEvents.length,2);
  assert.deepEqual(driverEvents.map(e=>[e.action,e.version,e.role]),[["deactivate","1","Driver"],["reactivate","2","Driver"]]);
  assert.deepEqual(directoryEvents.map(({operation_id,...e})=>{assert.match(operation_id,/^[0-9a-f-]{36}$/);return e;}),[
   {organization_id:a,target_membership_id:target,actor_membership_id:fixture.admin.membershipId,version:"1",action:"deactivate",previous_status:"approved",next_status:"deactivated",role:"Finance Manager",revoked_sessions:"1"},
   {organization_id:a,target_membership_id:target,actor_membership_id:fixture.admin.membershipId,version:"2",action:"reactivate",previous_status:"deactivated",next_status:"approved",role:"Finance Manager",revoked_sessions:"0"}
  ]);
  assert.notEqual(directoryEvents[0].operation_id,directoryEvents[1].operation_id);
  assert.equal((await get(lifePath(target),adminToken)).lifecycle.version,"2");
  const recovered=(await get(lifePath(target)+"/operations/"+directoryEvents[0].operation_id,adminToken)).lifecycle;
  assert.equal(recovered.version,"1");assert.equal(recovered.action,"deactivate");
  await get(lifePath(target)+"/operations/"+directoryEvents[0].operation_id,peerToken,404);
  await get("/auth/me",targetToken,401);
  const fresh=await login(fixture.directoryTarget);await get("/auth/me",fresh);
  await lifePost(target,{...lifeBody,operationId:directoryEvents[0].operation_id},adminToken,409);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[])",[orgs])).rows[0].n,4);

  const driverId=fixture.driver.membershipId;
  const beforeHistory=async()=>Object.fromEntries(await Promise.all(["public.vehicle_assignment_history","public.trips","fmr_membership.decisions","fmr_membership.lifecycle_events","public.organization_memberships"].map(async table=>[table,(await pool.query("SELECT to_jsonb(t) AS row FROM "+table+" t WHERE organization_id=ANY($1::bigint[]) ORDER BY to_jsonb(t)::text",[orgs])).rows])));
  const historyBefore=await beforeHistory();
  const assignments=(await get(historyPath(driverId,"assignments","?limit=1"),adminToken)).history;
  const expectedAssignments=(await pool.query('SELECT assignment_id::text AS cursor,vehicle_id AS "vehicleId",assigned_at::text AS "assignedAt",unassigned_at::text AS "unassignedAt",unassignment_reason AS reason FROM public.vehicle_assignment_history WHERE organization_id=$1 AND driver_membership_id=$2 ORDER BY assignment_id',[a,driverId])).rows;
  assert.equal(expectedAssignments.length,1);assert.ok(expectedAssignments[0].unassignedAt);
  assert.deepEqual(assignments.rows,expectedAssignments);assert.equal(assignments.nextCursor,null);
  const trips=(await get(historyPath(driverId,"trips"),adminToken)).history;
  assert.equal(trips.rows.length,1);assert.equal(trips.rows[0].cursor,trip.trip_id);assert.equal(trips.rows[0].purpose,fixture.purpose);assert.equal(trips.rows[0].status,"completed");
  const page1=(await get(historyPath(driverId,"audit","?limit=1"),adminToken)).history;
  assert.equal(page1.nextCursor,"1");assert.equal(page1.rows[0].action,"deactivate");
  const page2=(await get(historyPath(driverId,"audit","?limit=1&after="+page1.nextCursor),adminToken)).history;
  assert.equal(page2.nextCursor,null);assert.equal(page2.rows[0].action,"reactivate");
  assert.deepEqual([...page1.rows,...page2.rows].map(e=>[e.cursor,e.action,e.actorMembershipId]),driverEvents.map(e=>[e.version,e.action,e.actor_membership_id]));
  const approval=(await get(historyPath(fixture.pendingApprove.membershipId,"audit"),adminToken)).history;
  const rejection=(await get(historyPath(fixture.pendingReject.membershipId,"audit"),adminToken)).history;
  assert.equal(approval.rows[0].action,"approve");assert.equal(rejection.rows[0].action,"reject");
  for(const kind of ["assignments","trips","audit"])await get(historyPath(driverId,kind),peerToken,404);
  assert.deepEqual(await beforeHistory(),historyBefore);
  console.log("ADM05B_HISTORY_DATABASE_VERIFIED");
  console.log("ADM04B_LIFECYCLE_DATABASE_VERIFIED");
  console.log("ADM03_EMPLOYEE_SUMMARY_DATABASE_VERIFIED");
  const inviteRows=(await pool.query("SELECT employee_id,revoked_at,revoked_by_membership_id::text FROM fmr_onboarding.invitations WHERE organization_id=$1 AND employee_id=$2",[a,"browser-invitation"])).rows;
  assert.equal(inviteRows.length,1);assert.ok(inviteRows[0].revoked_at);assert.equal(inviteRows[0].revoked_by_membership_id,fixture.admin.membershipId);
  assert.deepEqual((await get("/invitations",peerToken)).invitation.rows,[]);
  const accepted=(await pool.query("SELECT membership_id::text,organization_id::text,user_id,employee_id,role,status FROM public.organization_memberships WHERE organization_id=$1 AND employee_id='browser-acceptance'",[c])).rows;
  assert.equal(accepted.length,1);
  const acceptedId=accepted[0].membership_id;
  assert.deepEqual(accepted[0],{membership_id:acceptedId,organization_id:c,user_id:fixture.foreign.userId,employee_id:"browser-acceptance",role:"Driver",status:"pending"});
  assert.equal((await pool.query("SELECT accepted_membership_id::text AS id FROM fmr_onboarding.invitations WHERE invitation_id=$1",[fixture.acceptance.invitationId])).rows[0].id,acceptedId);
  assert.equal((await pool.query("SELECT count(*)::int n FROM public.user_sessions WHERE organization_id=$1 AND user_id=$2",[c,fixture.foreign.userId])).rows[0].n,0);
  const pendingLogin=await fetch(origin+"/api/tenant/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:fixture.foreign.email,password,organizationId:c})});
  assert.equal(pendingLogin.status,401);
  const recipientToken=await login(fixture.foreign);
  await acceptHttp(recipientToken,fixture.acceptance,403);
  const freshTargetAdmin=await login(fixture.invitationAdmin);
  await post(acceptedId,{action:"approve",role:"Driver"},freshTargetAdmin,200);
  const approvedToken=await login({...fixture.foreign,organizationId:c});
  const approvedProfile=(await get("/auth/me",approvedToken)).profile;
  assert.equal(approvedProfile.organizationId,c);assert.equal(approvedProfile.membershipId,acceptedId);assert.equal(approvedProfile.role,"Driver");
  const newAccounts=(await pool.query("SELECT id,status,role,employee_id,firstname,lastname,password FROM public.users WHERE email=$1",[newAccountEmail])).rows;
  assert.equal(newAccounts.length,1);
  const {id:newUser,password:newHash,...newAccount}=newAccounts[0];
  assert.deepEqual(newAccount,{status:"pending",role:null,employee_id:null,firstname:"New",lastname:"Employee"});
  assert.equal(bcrypt.getRounds(newHash),12);assert.equal(await bcrypt.compare(password,newHash),true);
  const newMembers=(await pool.query("SELECT membership_id::text,organization_id::text,user_id,role,status FROM public.organization_memberships WHERE user_id=$1",[newUser])).rows;
  assert.equal(newMembers.length,1);
  assert.deepEqual(newMembers[0],{membership_id:newMembers[0].membership_id,organization_id:c,user_id:newUser,role:"Driver",status:"pending"});
  assert.equal((await pool.query("SELECT registered_user_id FROM fmr_onboarding.invitations WHERE invitation_id=$1",[fixture.registration.invitationId])).rows[0].registered_user_id,newUser);
  assert.equal((await pool.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[newUser])).rows[0].n,0);
  const deniedLogin=await fetch(origin+"/api/tenant/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:newAccountEmail,password,organizationId:c})});
  assert.equal(deniedLogin.status,401);
  await post(newMembers[0].membership_id,{action:"approve",role:"Driver"},freshTargetAdmin,409);
  const verifiedAccount=(await pool.query("SELECT id,status,role,employee_id FROM public.users WHERE email=$1",[verificationEmail])).rows[0];
  assert.deepEqual(verifiedAccount,{id:verifiedAccount.id,status:"approved",role:null,employee_id:null});
  const verificationMembership=(await pool.query("SELECT membership_id::text,status FROM public.organization_memberships WHERE user_id=$1 AND organization_id=$2",[verifiedAccount.id,c])).rows[0];
  assert.deepEqual(verificationMembership,{membership_id:vr.membershipId,status:"pending"});
  assert.equal((await pool.query("SELECT count(*)::int n FROM fmr_onboarding.identity_verifications WHERE proof_id=$1 AND user_id=$2",[challenge.challengeId,verifiedAccount.id])).rows[0].n,1);
  assert.equal((await pool.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[verifiedAccount.id])).rows[0].n,0);
  const deniedVerifiedLogin=await fetch(origin+"/api/tenant/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:verificationEmail,password,organizationId:c})});
  assert.equal(deniedVerifiedLogin.status,401);
  const replay=await fetch(verificationUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(fixture.verification)});
  assert.equal(replay.status,403);
  await post(vr.membershipId,{action:"approve",role:"Driver"},freshTargetAdmin,200);
  const verifiedToken=await login({email:verificationEmail,organizationId:c});
  const verifiedProfile=(await get("/auth/me",verifiedToken)).profile;
  assert.equal(verifiedProfile.organizationId,c);assert.equal(verifiedProfile.membershipId,vr.membershipId);assert.equal(verifiedProfile.role,"Driver");
  console.log("ADMIN_EMAIL_VERIFICATION_BROWSER_DATABASE_VERIFIED");
  console.log("ADMIN_NEW_ACCOUNT_REGISTRATION_BROWSER_DATABASE_VERIFIED");
  console.log("ADMIN_EXISTING_ACCOUNT_ONBOARDING_BROWSER_DATABASE_VERIFIED");
  const adminDeliveryView=(await get("/invitations",adminToken)).invitation.rows.find(r=>r.employeeId==="browser-invitation");
  assert.equal(adminDeliveryView.deliveryStatus,"not_queued");assert.equal(adminDeliveryView.deliveryQueuedAt,null);
  assert.equal(adminDeliveryView.deliveryClaimedAt,null);assert.equal(adminDeliveryView.deliveryFinishedAt,null);
  const replacement=(await pool.query("SELECT i.invitation_id::text,i.email,i.employee_id,i.requested_role,i.superseded_at,d.state FROM fmr_onboarding.invitations i JOIN fmr_onboarding.invitation_delivery d USING(organization_id,invitation_id) WHERE i.organization_id=$1 AND i.renewed_from_invitation_id=$2",[a,expiredInvite.invitationId])).rows;
  assert.equal(replacement.length,1);assert.equal(replacement[0].state,"queued");assert.equal(replacement[0].employee_id,"browser-expired");assert.equal(replacement[0].email,tag+"-browser-renew@example.invalid");assert.equal(replacement[0].requested_role,"Driver");
  assert.ok((await pool.query("SELECT superseded_at FROM fmr_onboarding.invitations WHERE invitation_id=$1",[expiredInvite.invitationId])).rows[0].superseded_at);
  const renewalView=(await get("/invitations",adminToken)).invitation.rows;
  assert.equal(renewalView.find(r=>r.invitationId===expiredInvite.invitationId).renewalEligible,false);
  assert.equal(renewalView.find(r=>r.invitationId===replacement[0].invitation_id).deliveryStatus,"queued");
  console.log("ADMIN_INVITATION_RENEWAL_BROWSER_DATABASE_VERIFIED");
  // A single employee crosses every boundary using the actual renewed
  // credential, not a separately created account for each subsystem.
  deliveryWorker=new Pool({host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_delivery_worker_executor",password:"ci_only_delivery_worker_executor",ssl:false,max:1,connectionTimeoutMillis:3000});
  const mailbox=new Map(),delivery=app.locals.invitationRenewalDelivery;
  const scope={organizationId:a,invitationId:replacement[0].invitation_id};
  const processed=await require("../src/modules/accounts/invitation-delivery-worker.cjs").processSyntheticDelivery(deliveryWorker,delivery.key,delivery.keyId,scope,mailbox);
  assert.equal(processed.status,"simulated_delivered");assert.equal(mailbox.size,1);
  const message=mailbox.get(processed.attemptId);assert.equal(message.email,renewalEmail);
  assert.equal((await get("/invitations",adminToken)).invitation.rows.find(r=>r.invitationId===scope.invitationId).deliveryStatus,"simulated_delivered");
  const sendJson=(url,body)=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const registerBody=credential=>({invitationId:credential.invitationId,secret:credential.secret,firstname:"Renewed",lastname:"Employee",password});
  assert.equal((await sendJson(registrationUrl,registerBody(expiredInvite))).status,403);
  const registeredResponse=await sendJson(registrationUrl,registerBody(message));
  assert.equal(registeredResponse.status,201);
  const registration=(await registeredResponse.json()).registration;
  assert.equal(registration.organizationId,a);assert.equal(registration.status,"pending");
  mailbox.clear();
  const renewedAccount=(await pool.query("SELECT id,status FROM public.users WHERE email=$1",[renewalEmail])).rows[0];
  assert.equal(renewedAccount.status,"pending");
  const loginBody={email:renewalEmail,password,organizationId:a};
  const loginUrl=origin+"/api/tenant/auth/login";
  assert.equal((await sendJson(loginUrl,loginBody)).status,401);
  const freshAdmin=await login(fixture.admin);
  await post(registration.membershipId,{action:"approve",role:"Driver"},freshAdmin,409);
  const {issueEmailChallenge}=require("../src/modules/accounts/tenant-email-challenge.cjs");
  const {renewExpiredEmailChallenge}=require("../src/modules/accounts/tenant-onboarding-renewal.cjs");
  const first=await issueEmailChallenge(challengeIssuer,scope);assert.equal(first.ok,true);
  await pool.query("UPDATE fmr_onboarding.email_challenges SET issued_at=statement_timestamp()-interval '11 minutes',expires_at=statement_timestamp()-interval '1 minute' WHERE challenge_id=$1",[first.challengeId]);
  const renewed=await renewExpiredEmailChallenge(challengeIssuer,{organizationId:a,challengeId:first.challengeId});assert.equal(renewed.ok,true);
  assert.equal((await sendJson(verificationUrl,{challengeId:first.challengeId,secret:first.secret})).status,403);
  const proof=await sendJson(verificationUrl,{challengeId:renewed.challengeId,secret:renewed.secret});
  assert.equal(proof.status,200);
  const verifiedResult=(await proof.json()).verification;
  assert.equal(verifiedResult.membershipId,registration.membershipId);assert.equal(verifiedResult.membershipStatus,"pending");
  assert.equal((await pool.query("SELECT status FROM public.users WHERE id=$1",[renewedAccount.id])).rows[0].status,"approved");
  assert.equal((await pool.query("SELECT count(*)::int n FROM fmr_onboarding.identity_verifications WHERE proof_id=$1 AND user_id=$2",[renewed.challengeId,renewedAccount.id])).rows[0].n,1);
  assert.equal((await sendJson(loginUrl,loginBody)).status,401);
  await post(registration.membershipId,{action:"approve",role:"Driver"},peerToken,404);
  await post(registration.membershipId,{action:"approve",role:"Driver"},freshAdmin,200);
  const activated=await login({email:renewalEmail,organizationId:a});
  const profile=(await get("/auth/me",activated)).profile;
  assert.equal(profile.organizationId,a);assert.equal(profile.membershipId,registration.membershipId);assert.equal(profile.role,"Driver");
  assert.equal((await sendJson(loginUrl,{...loginBody,organizationId:b})).status,401);
  console.log("ADMIN_ONBOARDING_SINGLE_ACCOUNT_JOURNEY_VERIFIED");
  console.log("ADMIN_INVITATION_DELIVERY_STATUS_BROWSER_VERIFIED");
  console.log("ADMIN_INVITATION_MANAGEMENT_BROWSER_DATABASE_VERIFIED");
  console.log("PRODUCT03D_MEMBERSHIP_BROWSER_DATABASE_VERIFIED");
  console.log("TENANT_BROWSER_DATABASE_VERIFIED");
 }finally{
  try{if(server?.listening)await new Promise(resolve=>server.close(resolve));if(verified&&orgs.length){
   if(newAccountEmail){const registered=(await pool.query("SELECT id FROM public.users WHERE email=$1",[newAccountEmail])).rows;for(const row of registered)users.push(row.id);}
   if(renewalEmail){const registered=(await pool.query("SELECT id FROM public.users WHERE email=$1",[renewalEmail])).rows;for(const row of registered)users.push(row.id);}
   if(verificationEmail){const registered=(await pool.query("SELECT id FROM public.users WHERE email=$1",[verificationEmail])).rows;for(const row of registered)users.push(row.id);}
   await pool.query("DELETE FROM fmr_onboarding.email_challenges WHERE organization_id=ANY($1::bigint[])",[orgs]);
   await pool.query("DELETE FROM fmr_onboarding.identity_verifications WHERE organization_id=ANY($1::bigint[])",[orgs]);
   await pool.query("DELETE FROM fmr_onboarding.invitation_delivery WHERE organization_id=ANY($1::bigint[])",[orgs]);
   await pool.query("DELETE FROM fmr_onboarding.invitations WHERE organization_id=ANY($1::bigint[])",[orgs]);
   await pool.query("DELETE FROM fmr_membership.lifecycle_events WHERE organization_id=ANY($1::bigint[])",[orgs]);
   await pool.query("DELETE FROM fmr_membership.decisions WHERE organization_id=ANY($1::bigint[])",[orgs]);
   for(const table of ["trip_expense_evidence_claims","trip_advance_settlements","trip_expense_payments","trip_expense_requests","trip_execution","trip_dispatches","trip_authorizations","trips","vehicle_assignment_history","vehicles","user_sessions","organization_memberships","organizations"])await pool.query("DELETE FROM public."+table+" WHERE organization_id=ANY($1::bigint[])",[orgs]);
   if(users.length)await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
  }}finally{await Promise.all([runtimePool.end(),pool.end(),app?.locals.membershipExecutor?.end(),app?.locals.auditReader?.end(),app?.locals.invitationExecutor?.end(),app?.locals.invitationAcceptanceExecutor?.end(),app?.locals.invitationRegistrationExecutor?.end(),app?.locals.emailVerificationExecutor?.end(),challengeIssuer?.end(),deliveryWorker?.end()]);}
 }
});

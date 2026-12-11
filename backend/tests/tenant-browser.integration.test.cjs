"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes}=require("node:crypto");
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
 assert.ok(process.env.TEST_TENANT_RUNTIME_PASSWORD,"Dedicated test runtime password required");
 const {Pool}=require("pg");
 const pool=new Pool({host:process.env.db_host,port:Number(process.env.db_port||5432),database:process.env.db_name,user:process.env.db_user,password:process.env.db_password});
 process.env.DB_USER="fleet_master_runtime";process.env.DB_PASSWORD=process.env.TEST_TENANT_RUNTIME_PASSWORD;
 const runtimePool=require("../src/config/database.js"),bcrypt=require("bcryptjs");
 const orgs=[],users=[];let server,verified=false;
 const tag=randomBytes(8).toString("hex"),password=randomBytes(24).toString("hex");
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,"fleet_master_assignment_test");verified=true;
  assert.equal((await runtimePool.query("SELECT session_user AS name")).rows[0].name,"fleet_master_runtime");
  await assert.rejects(runtimePool.query("SELECT * FROM public.vehicles"),e=>e.code==="42501");
  await assert.rejects(runtimePool.query("CREATE TABLE public.forbidden_runtime_probe(id int)"),e=>e.code==="42501");
  const app=require("../src/app.js");
  server=app.listen(0,"127.0.0.1");await new Promise((resolve,reject)=>{server.once("listening",resolve);server.once("error",reject);});
  const origin="http://127.0.0.1:"+server.address().port;
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Browser fixture',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  const a=await org("a"),b=await org("b"),hash=await bcrypt.hash(password,10);
  async function member(o,suffix,role,firstname="Synthetic Browser Employee"){
   const email=tag+"-"+suffix+"@example.invalid";
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status,firstname,lastname) VALUES ($1,$2,$3,'admin','approved',$4,'Long Name For Wrapping') RETURNING id",[email,hash,tag+"-"+suffix,firstname])).rows[0].id;users.push(user);
   const membershipId=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   return {email,organizationId:o,membershipId};
  }
  const fixture={origin,password,plate:"B"+tag,purpose:"Browser journey "+tag,receipt:"Receipt-"+tag,payment:"Payment-"+tag,today:(await pool.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS day")).rows[0].day,admin:await member(a,"admin","admin"),fleet:await member(a,"fleet","Fleet Manager"),driver:await member(a,"driver","Driver"),finance:await member(a,"finance","Finance Manager"),foreign:await member(b,"foreign","Fleet Manager")};
  for(let i=1;i<=16;i++){const record=await member(a,"directory-"+String(i).padStart(2,"0"),"Finance Manager",i===16?"Synthetic Directory Search":undefined);if(i===16)fixture.directoryTarget=record;}
  fixture.foreignAdmin=await member(b,"peer-admin","admin");
  await new Promise((resolve,reject)=>{
   const child=spawn("python3",[path.resolve(__dirname,"../../frontend/tests/browser/tenant_workflow.py")],{env:{...process.env,FMR_BROWSER_FIXTURE:JSON.stringify(fixture)},stdio:["ignore","pipe","inherit"]});
   let passed=false,responsive=false,directory=false,details=false,output="";
   child.stdout.on("data",chunk=>{output+=chunk.toString();if(output.includes("TENANT_BROWSER_WORKFLOW_PASSED"))passed=true;if(output.includes("TENANT_RESPONSIVE_CHECKS_PASSED 36"))responsive=true;if(output.includes("PRODUCT01_EMPLOYEE_BROWSER_PASSED"))directory=true;if(output.includes("PRODUCT02_EMPLOYEE_BROWSER_PASSED"))details=true;});
   const timer=setTimeout(()=>child.kill("SIGKILL"),420000);
   child.once("error",e=>{clearTimeout(timer);reject(e);});
   child.once("close",code=>{clearTimeout(timer);if(code===0&&passed&&responsive&&directory&&details){console.log("PRODUCT02_EMPLOYEE_BROWSER_VERIFIED");console.log("PRODUCT01_EMPLOYEE_BROWSER_VERIFIED");console.log("TENANT_RESPONSIVE_CHECKS_VERIFIED 36");resolve();}else reject(Error("Real browser workflow failed (exit "+code+")"));});
  });
  const {rows:[trip]}=await pool.query("SELECT trip_id,status,organization_id::text AS organization_id FROM public.trips WHERE organization_id=$1 AND purpose=$2",[a,fixture.purpose]);
  assert.equal(trip.status,"completed");assert.equal(trip.organization_id,a);
  assert.equal((await pool.query("SELECT current_odometer FROM public.vehicles WHERE organization_id=$1 AND plate_number=$2",[a,fixture.plate])).rows[0].current_odometer,20);
  assert.deepEqual((await pool.query("SELECT p.amount,e.funding_mode,e.status FROM public.trip_expense_payments p JOIN public.trip_expense_requests e ON e.expense_id=p.expense_id WHERE p.organization_id=$1 AND p.trip_id=$2",[a,trip.trip_id])).rows,[{amount:"5000.00",funding_mode:"reimbursement",status:"approved"}]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.trips WHERE organization_id=$1",[b])).rows[0].n,0);
  console.log("TENANT_BROWSER_DATABASE_VERIFIED");
 }finally{
  try{if(server?.listening)await new Promise(resolve=>server.close(resolve));if(verified&&orgs.length){
   for(const table of ["trip_expense_evidence_claims","trip_advance_settlements","trip_expense_payments","trip_expense_requests","trip_execution","trip_dispatches","trip_authorizations","trips","vehicle_assignment_history","vehicles","user_sessions","organization_memberships","organizations"])await pool.query("DELETE FROM public."+table+" WHERE organization_id=ANY($1::bigint[])",[orgs]);
   if(users.length)await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
  }}finally{await Promise.all([runtimePool.end(),pool.end()]);}
 }
});

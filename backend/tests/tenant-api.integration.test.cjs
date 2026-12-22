"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes,randomUUID}=require("node:crypto");
test("tenant-only HTTP workflow: company isolation, trip authorization, driver expenses and completion",async()=>{
 assert.equal(process.env.RUN_TENANT_API_INTEGRATION,"1");
 assert.ok(!process.env.DATABASE_URL);
 assert.ok(["localhost","127.0.0.1","::1"].includes(process.env.db_host));
 assert.equal(process.env.DB_HOST??process.env.db_host,process.env.db_host);
 assert.equal(process.env.DB_NAME,"fleet_master_assignment_test");
 assert.equal(process.env.db_name,"fleet_master_assignment_test");
 process.env.JWT_SECRET=randomBytes(48).toString("hex");
 process.env.TENANT_ONLY_MODE="true";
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
  const base="http://127.0.0.1:"+server.address().port;
  async function call(path,{method="GET",token,body,status=200}={}){
   const res=await fetch(base+path,{method,headers:{...(token?{Authorization:"Bearer "+token}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
   assert.equal(res.status,status,method+" "+path);
   return res.status===204||!res.headers.get("content-type")?.includes("application/json")?null:res.json();
  }
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('HTTP test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  const a=await org("a"),b=await org("b"),hash=await bcrypt.hash(password,10);
  async function member(o,suffix,role){
   const email=tag+"-"+suffix+"@example.invalid";
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status,firstname,lastname) VALUES ($1,$2,$3,'admin','approved',$4,'Fixture Surname') RETURNING id",[email,hash,tag+"-"+suffix,suffix==="driver"?"Unique Name Probe":"Synthetic Employee"])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   const session=await call("/api/tenant/auth/login",{method:"POST",body:{email,password,organizationId:o}});
   assert.equal(session.role,role);return {...session,membership};
  }
  const fleet=await member(a,"fleet","Fleet Manager"),driver=await member(a,"driver","Driver"),finance=await member(a,"finance","Finance Manager"),foreign=await member(b,"foreign","Fleet Manager");
  const admin=await member(a,"admin","admin"),foreignAdmin=await member(b,"peer-admin","admin");
  await require("./helpers/onboarding-invitation-probe.cjs").verifyInvitationPersistence(pool,a,b,admin.membership);
  const directory="/api/tenant/employees";
  const first=await call(directory+"?limit=2",{token:admin.token});
  assert.equal(first.employees.length,2);assert.equal(first.nextCursor,first.employees.at(-1).membership_id);
  const next=await call(directory+"?limit=2&after="+first.nextCursor,{token:admin.token});
  assert.equal(next.nextCursor,null);
  assert.deepEqual([...first.employees,...next.employees].map(e=>e.employee_id),["fleet","driver","finance","admin"]);
  assert.ok([...first.employees,...next.employees].every(e=>!Object.hasOwn(e,"email")&&!Object.hasOwn(e,"password")&&!Object.hasOwn(e,"user_id")));
  assert.deepEqual((await call(directory+"?search=DRIVER",{token:admin.token})).employees.map(e=>e.employee_id),["driver"]);
  assert.deepEqual((await call(directory+"?search=peer-admin",{token:admin.token})).employees,[]);
  assert.deepEqual((await call(directory+"?search=driver",{token:foreignAdmin.token})).employees,[]);
  assert.deepEqual((await call(directory+"?search="+encodeURIComponent("%_"),{token:admin.token})).employees,[]);
  await call(directory+"?search=a&search=b",{token:admin.token,status:400});
  await call(directory+"?search="+"x".repeat(81),{token:admin.token,status:400});
  await call(directory+"?search=driver",{token:fleet.token,status:403});
  const roleQuery="?membershipRole="+encodeURIComponent("Fleet Manager");
  assert.deepEqual((await call(directory+roleQuery,{token:admin.token})).employees.map(e=>e.employee_id),["fleet"]);
  assert.deepEqual((await call(directory+"?membershipRole=Driver&status=approved&search=DRIVER&limit=1",{token:admin.token})).employees.map(e=>e.employee_id),["driver"]);
  assert.deepEqual((await call(directory+"?membershipRole=Driver",{token:foreignAdmin.token})).employees,[]);
  assert.deepEqual((await call(directory+"?membershipRole=Driver&search=peer-admin",{token:admin.token})).employees,[]);
  for(const query of ["?membershipRole=driver","?membershipRole=","?membershipRole=Driver&membershipRole=admin","?membershipRole="+encodeURIComponent("Driver' OR 1=1")])await call(directory+query,{token:admin.token,status:400});
  for(const actor of [fleet,driver,finance])await call(directory+"?membershipRole=Driver",{token:actor.token,status:403});
  await call(directory+"?membershipRole=Driver",{status:401});
  console.log("ADMIN_DIRECTORY_ROLE_FILTER_HTTP_VERIFIED");
  console.log("PRODUCT01_EMPLOYEE_HTTP_VERIFIED");
  assert.deepEqual((await call(directory+"?search="+encodeURIComponent("  UNIQUE NAME PROBE fixture SURNAME "),{token:admin.token})).employees.map(e=>e.employee_id),["driver"]);
  const target=directory+"/"+driver.membership,peer=directory+"/"+foreignAdmin.membership;
  const detail=(await call(target,{token:admin.token})).employee;
  assert.deepEqual(detail,{membership_id:String(driver.membership),employee_id:"driver",role:"Driver",status:"approved",firstname:"Unique Name Probe",lastname:"Fixture Surname",account_status:"approved"});
  assert.deepEqual(await call(peer,{token:admin.token,status:404}),await call(directory+"/9223372036854775807",{token:admin.token,status:404}));
  await call(target,{token:foreignAdmin.token,status:404});
  for(const actor of [fleet,driver,finance])await call(target,{token:actor.token,status:403});
  await call(target,{status:401});
  for(const id of ["0","01","9223372036854775808"])await call(directory+"/"+id,{token:admin.token,status:400});
  await call(target,{method:"POST",token:admin.token,body:{status:"deactivated"},status:404});
  assert.deepEqual((await call(target,{token:admin.token})).employee,detail);
  console.log("PRODUCT02_EMPLOYEE_HTTP_VERIFIED");
  // PRODUCT-03A is a policy-only increment. Check actual effective ACLs
  // without executing a mutation or changing any grant.
  const {rows:acl}=await pool.query(`
   SELECT role,
     has_column_privilege(role,'public.organization_memberships','status','UPDATE') AS membership_status,
     has_column_privilege(role,'public.organization_memberships','role','UPDATE') AS membership_role,
     has_any_column_privilege(role,'public.organization_memberships','INSERT') AS membership_insert,
     has_table_privilege(role,'public.organization_memberships','DELETE') AS membership_delete,
     has_column_privilege(role,'public.users','status','UPDATE') AS account_status,
     has_column_privilege(role,'public.users','role','UPDATE') AS account_role
   FROM unnest(ARRAY['fleet_master_runtime','fleet_master_operations','fleet_master_operations_read']) AS roles(role)
   ORDER BY role
  `);
  assert.equal(acl.length,3);
  for(const {role,...permissions} of acl)assert.deepEqual(permissions,{membership_status:false,membership_role:false,membership_insert:false,membership_delete:false,account_status:false,account_role:false},role);
  await call(target+"/decision",{method:"POST",token:admin.token,body:{action:"reject"},status:404});
  assert.deepEqual((await call(target,{token:admin.token})).employee,detail);
  console.log("PRODUCT03A_MEMBERSHIP_WRITE_BOUNDARY_VERIFIED");
  await call("/login",{method:"POST",body:{email:"invalid",password:"invalid"},status:404});
  await call("/vehicles",{token:fleet.token,status:404});
  await call("/get-all-users",{token:fleet.token,status:404});
  await call("/api/tenant/vehicles",{status:401});
  // Exercise the actual transaction boundary, not only the isolated SQL probe.
  const {withTenantTransaction}=require("../src/middleware/tenant-transaction.js");
  const {verifyTenantToken}=require("../src/middleware/tenant-authentication.js");
  const access=verifyTenantToken(fleet.token,process.env.JWT_SECRET);
  await withTenantTransaction(runtimePool,{...access,allowedRoles:["Fleet Manager"]},async(client)=>{
   assert.equal((await client.query("SELECT current_user AS name")).rows[0].name,"fleet_master_operations");
   assert.equal((await client.query("SELECT count(*)::int AS n FROM public.vehicles")).rows[0].n,0);
  });
  await assert.rejects(withTenantTransaction(runtimePool,{...access,allowedRoles:["Fleet Manager"]},client=>client.query("SELECT password FROM public.users")),e=>e.code==="42501");
  const v=(await call("/api/tenant/vehicles",{method:"POST",token:fleet.token,body:{plate_number:"T"+tag,make:"Test",model:"Test",year:2022,current_odometer:0,organization_id:b},status:201})).vehicle;
  const foreignVehicle=(await call("/api/tenant/vehicles",{method:"POST",token:foreign.token,body:{plate_number:"F"+tag,make:"Test",model:"Test",year:2022,current_odometer:0},status:201})).vehicle;
  await withTenantTransaction(runtimePool,{...access,allowedRoles:["Fleet Manager"]},async(client)=>{
   const rows=await client.query("SELECT vehicle_id FROM public.vehicles");assert.deepEqual(rows.rows,[{vehicle_id:v.vehicle_id}]);
   assert.equal((await client.query("UPDATE public.vehicles SET make='Denied' WHERE vehicle_id=$1",[foreignVehicle.vehicle_id])).rowCount,0);
  });
  assert.deepEqual((await call("/api/tenant/vehicles",{token:foreign.token})).vehicles.map(x=>x.vehicle_id),[foreignVehicle.vehicle_id]);
  await call("/api/tenant/vehicles/"+v.vehicle_id,{token:foreign.token,status:404});
  await call("/api/tenant/vehicles",{token:driver.token,status:403});
  const assignment=(await call("/api/tenant/vehicles/"+v.vehicle_id+"/assignment",{method:"POST",token:fleet.token,body:{membershipId:driver.membership},status:201})).assignment;
  assert.equal((await call("/api/tenant/vehicles/"+v.vehicle_id,{token:fleet.token})).vehicle.assignment_id,assignment.assignment_id);
  const today=(await pool.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS day")).rows[0].day;
  const trip=(await call("/api/tenant/trips",{method:"POST",token:fleet.token,status:201,body:{vehicle_id:v.vehicle_id,driver_membership_id:driver.membership,assignment_id:assignment.assignment_id,purpose:"Synthetic journey",origin:"Kigali",destination:"Musanze",departure_date:today,return_date:today,estimated_budget:"20000.00"}})).trip;
  const root="/api/tenant/trips/"+trip.trip_id;
  const action=(suffix,token,body,status=200)=>call(root+suffix,{method:"POST",token,body,status});
  await call(root,{token:foreign.token,status:404});
  await call(root,{token:finance.token,status:404});
  await action("/submit",fleet.token,{});
  await action("/decision",foreign.token,{decision:"approved",approved_amount:"20000",decision_note:"No"},403);
  await action("/decision",finance.token,{decision:"approved",approved_amount:"20000",decision_note:"Authorized"});
  await action("/dispatch",fleet.token,{safety_confirmed:true,starting_odometer:0,readiness_note:"Synthetic check"});
  assert.equal((await action("/departure",driver.token,{})).trip.status,"in progress");
  const expense=(await action("/expenses",driver.token,{funding_mode:"reimbursement",category:"Lunch",expense_date:today,requested_amount:"5000",justification:"Personal cash meal",evidence_reference:"Receipt-"+tag,client_request_id:randomUUID()},201)).expense;
  const e="/expenses/"+expense.expense_id;
  await action(e+"/review",fleet.token,{decision:"endorse",review_note:"Work expense"});
  await action(e+"/decision",finance.token,{decision:"approve",approved_amount:"5000",decision_note:"Approved"});
  assert.equal((await call(root+"/balance",{token:driver.token})).balance.paid,"0.00");
  await action(e+"/payment",finance.token,{payment_confirmed:true,amount:"5000",payment_reference:"Payment-"+tag},201);
  await action("/return",driver.token,{final_odometer:20,return_note:"Returned"});
  assert.equal((await action("/complete",fleet.token,{completion_note:"Verified"})).trip.status,"completed");
  assert.equal((await call(root+"/balance",{token:finance.token})).balance.paid,"5000.00");
  await call(root+"/expenses",{token:foreign.token,status:404});
  // Maintenance and fuel must use the same restricted role and organization boundary.
  const vehicleRoot="/api/tenant/vehicles/"+v.vehicle_id;
  await call(vehicleRoot+"/withdraw",{method:"POST",token:fleet.token,body:{reason:"Synthetic safety defect"}});
  const request=(await call("/api/tenant/maintenance/budgets",{method:"POST",token:fleet.token,body:{vehicle_id:v.vehicle_id,requested_amount:"10000",justification:"Synthetic repair"},status:201})).request;
  await call(vehicleRoot+"/maintenance/start",{method:"POST",token:fleet.token,body:{requestId:request.request_id,odometer_reading:20},status:409});
  await call("/api/tenant/maintenance/budgets/"+request.request_id+"/decision",{method:"POST",token:finance.token,body:{decision:"approved",approved_amount:"10000",decision_note:"Authorized"}});
  const repair=await call(vehicleRoot+"/maintenance/start",{method:"POST",token:fleet.token,body:{requestId:request.request_id,odometer_reading:20},status:201});
  const repairRoot=vehicleRoot+"/maintenance/"+repair.maintenance.maintenance_id;
  await call(repairRoot+"/complete",{method:"POST",token:fleet.token,body:{odometer_reading:20,actual_cost:"8000",completion_note:"Repaired",invoice_reference:"Invoice-"+tag}});
  await call(repairRoot+"/ready",{method:"POST",token:fleet.token,body:{safety_confirmed:true,readiness_note:"Checked"}});
  await call(repairRoot+"/reconcile",{method:"POST",token:finance.token,body:{decision:"accepted",review_note:"Verified"},status:201});
  assert.equal((await call("/api/tenant/maintenance/budgets",{token:finance.token})).requests[0].reconciled,true);
  await call(vehicleRoot+"/maintenance",{token:foreign.token,status:404});
  const proposal=(await call("/api/tenant/fuel-budgets",{method:"POST",token:fleet.token,status:201,body:{budget_month:today.slice(0,7),justification:"Synthetic fuel",items:[{vehicle_id:v.vehicle_id,energy_type:"diesel",is_included:true,requested_litres:"10",price_per_litre:"1500"}]}})).proposal;
  const fuelRoot="/api/tenant/fuel-budgets/"+proposal.proposal_id;
  await call(fuelRoot,{token:finance.token,status:404});
  await call(fuelRoot+"/submit",{method:"POST",token:fleet.token,body:{}});
  await call(fuelRoot+"/decision",{method:"POST",token:finance.token,body:{decision:"approved",decision_note:"Approved fuel"}});
  assert.equal((await call(fuelRoot,{token:finance.token})).proposal.status,"approved");
  await call(fuelRoot,{token:foreign.token,status:404});
  // Owner-specific metadata and private file boundary; scanner result is synthetic only.
  const driverDoc="/api/tenant/documents/driver/"+driver.membership;
  const vehicleDoc="/api/tenant/documents/vehicle/"+v.vehicle_id;
  const doc=(await call(driverDoc,{method:"POST",token:driver.token,status:201,body:{document_type:"Driving licence",document_reference:"Synthetic-"+tag,expiry_date:"2099-01-01"}})).document;
  assert.equal((await call(vehicleDoc,{token:fleet.token})).documents.length,0);
  assert.equal((await call(driverDoc,{token:fleet.token})).documents[0].document_id,doc.document_id);
  await call(driverDoc,{token:foreign.token,status:404});
  await call(driverDoc,{token:finance.token,status:403});
  const filePath=driverDoc+"/"+doc.document_id+"/file";
  const bytes=Buffer.from("%PDF-1.7\nSynthetic test only\n");
  const upload=await fetch(base+filePath,{method:"PUT",headers:{Authorization:"Bearer "+driver.token,"Content-Type":"application/pdf"},body:bytes});
  assert.equal(upload.status,201);assert.equal((await upload.json()).file.scan_status,"pending");
  await call(filePath,{token:fleet.token,status:404});
  assert.equal((await call(driverDoc,{token:fleet.token})).documents[0].scan_status,"pending");
  await call(driverDoc+"/"+doc.document_id+"/review",{method:"POST",token:fleet.token,body:{decision:"accepted",review_note:"Synthetic metadata"}});
  const digest=require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  await require("../src/modules/documents/tenant-document.service.js").recordTrustedScanResult(pool,{organizationId:a,documentId:doc.document_id,sha256:digest,verdict:"clean",scannerReference:"synthetic-fixture"});
  const file=await fetch(base+filePath,{headers:{Authorization:"Bearer "+fleet.token}});
  assert.equal(file.status,200);assert.match(file.headers.get("content-disposition"),/^attachment/);assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
  await call(filePath,{token:foreign.token,status:404});
  await call(vehicleDoc+"/"+doc.document_id+"/file",{token:fleet.token,status:404});
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.fleet_document_access_events WHERE organization_id=$1 AND document_id=$2",[a,doc.document_id])).rows[0].n,1);
  const messages="/api/tenant/messages",clientRequest=randomUUID();
  const payload={recipient_membership_id:driver.membership,client_request_id:clientRequest,subject:"Trip update",body:"Synthetic operational message"};
  const sent=(await call(messages,{method:"POST",token:fleet.token,body:payload,status:201})).message;
  assert.equal((await call(messages,{method:"POST",token:fleet.token,body:payload,status:201})).message.message_id,sent.message_id);
  await call(messages,{method:"POST",token:fleet.token,body:{...payload,body:"Changed retry"},status:409});
  await call(messages,{method:"POST",token:fleet.token,body:{...payload,recipient_membership_id:foreign.membership,client_request_id:randomUUID()},status:404});
  assert.equal((await call(messages+"?box=inbox",{token:driver.token})).messages[0].message_id,sent.message_id);
  assert.equal((await call(messages+"?box=inbox",{token:finance.token})).messages.length,0);
  assert.equal((await call(messages+"?box=inbox",{token:foreign.token})).messages.length,0);
  await call(messages+"/"+sent.message_id+"/read",{method:"POST",token:finance.token,body:{},status:404});
  await call(messages+"/"+sent.message_id+"/read",{method:"POST",token:fleet.token,body:{},status:404});
  const acknowledged=(await call(messages+"/"+sent.message_id+"/read",{method:"POST",token:driver.token,body:{}})).message;
  assert.ok(acknowledged.read_at);
  assert.equal((await call(messages+"?box=sent",{token:fleet.token})).messages[0].read_at,acknowledged.read_at);
  await call(messages,{method:"POST",token:driver.token,body:{recipient_membership_id:fleet.membership,client_request_id:randomUUID(),subject:"Re: Trip update",body:"Acknowledged"},status:201});
  await call(messages,{method:"POST",token:driver.token,body:{recipient_membership_id:finance.membership,client_request_id:randomUUID(),subject:"No direct routing",body:"Denied"},status:404});
  const financeAccess=verifyTenantToken(finance.token,process.env.JWT_SECRET);
  await withTenantTransaction(runtimePool,{...financeAccess,allowedRoles:["Finance Manager"]},async(client)=>{
   assert.equal((await client.query("SELECT count(*)::int AS n FROM public.tenant_messages")).rows[0].n,0);
  });
  await call("/api/tenant/auth/logout",{method:"POST",token:driver.token,status:204});
  await call(root,{token:driver.token,status:401});
 }finally{
  try{if(server?.listening)await new Promise(resolve=>server.close(resolve));if(verified&&orgs.length){
   for(const table of ["tenant_messages","fleet_document_access_events","fleet_document_files","fleet_documents","maintenance_reconciliations","maintenance_records","maintenance_financial_requests","vehicle_safety_withdrawals","fuel_budget_decisions","fuel_budget_submissions","fuel_budget_items","fuel_budget_proposals","trip_expense_evidence_claims","trip_advance_settlements","trip_expense_payments","trip_expense_requests","trip_execution","trip_dispatches","trip_authorizations","trips","vehicle_assignment_history","vehicles","user_sessions","organization_memberships","organizations"])await pool.query("DELETE FROM public."+table+" WHERE organization_id=ANY($1::bigint[])",[orgs]);
   if(users.length)await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);
  }}finally{await Promise.all([runtimePool.end(),pool.end()]);}
 }
});

"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Pool}=require("pg");
const {randomBytes}=require("node:crypto");
const tables=["vehicles","vehicle_assignment_history","maintenance_records","fuel_budget_proposals","fuel_budget_items","vehicle_safety_withdrawals","maintenance_financial_requests","maintenance_reconciliations","fuel_budget_submissions","fuel_budget_decisions","trips","trip_authorizations","trip_dispatches","trip_execution","trip_expense_requests","trip_expense_payments","trip_advance_settlements","trip_expense_evidence_claims","fleet_documents","fleet_document_files","fleet_document_access_events","tenant_messages"];
test("nonowner role is confined by PostgreSQL operational row policies",async()=>{
 assert.equal(process.env.RUN_OPERATIONAL_RLS_INTEGRATION,"1");
 assert.ok(!process.env.DATABASE_URL);
 assert.ok(["localhost","127.0.0.1","::1"].includes(process.env.db_host));
 assert.equal(process.env.DB_HOST??process.env.db_host,process.env.db_host);
 assert.equal(process.env.DB_NAME,"fleet_master_assignment_test");
 assert.equal(process.env.db_name,"fleet_master_assignment_test");
 const pool=new Pool({host:process.env.db_host,port:Number(process.env.db_port||5432),user:process.env.db_user,password:process.env.db_password,database:process.env.db_name,max:1});
 let client;
 try{
  client=await pool.connect();
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,"fleet_master_assignment_test");
  await client.query("BEGIN");
  // Fixture and grants are rolled back together; role provisioned only by test administrator.
  const tag=randomBytes(6).toString("hex");
  async function org(s){return (await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('RLS fixture',$1,'active') RETURNING organization_id",[tag+"-"+s])).rows[0].organization_id;}
  const a=await org("a"),b=await org("b");
  async function vehicle(o,s){return (await client.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"R"+tag+s])).rows[0].vehicle_id;}
  const va=await vehicle(a,"A"),vb=await vehicle(b,"B"),legacy=await vehicle(null,"L");
  const catalog=await client.query("SELECT c.relname,c.relrowsecurity,pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])",[tables]);
  assert.equal(catalog.rowCount,tables.length);
  assert.ok(catalog.rows.every(r=>r.relrowsecurity&&r.owner!=="fleet_master_rls_probe"));
  const policy=await client.query("SELECT tablename,permissive FROM pg_policies WHERE schemaname='public' AND policyname='tenant_boundary' AND tablename=ANY($1::text[])",[tables]);
  assert.equal(policy.rowCount,tables.length);assert.ok(policy.rows.every(r=>r.permissive==="RESTRICTIVE"));
  await client.query("GRANT USAGE ON SCHEMA public TO fleet_master_rls_probe");
  await client.query("GRANT SELECT ON "+tables.map(t=>"public."+t).join(",")+" TO fleet_master_rls_probe");
  await client.query("GRANT INSERT,UPDATE,DELETE ON public.vehicles TO fleet_master_rls_probe");
  await client.query("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO fleet_master_rls_probe");
  await client.query("SET LOCAL ROLE fleet_master_rls_probe");
  const role=(await client.query("SELECT current_user AS name,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolcanlogin FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(role,{name:"fleet_master_rls_probe",rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,rolcanlogin:false});
  for(const table of tables)assert.equal((await client.query("SELECT count(*)::int AS n FROM public."+table)).rows[0].n,0,"missing tenant context: "+table);
  await client.query("SELECT set_config('fmr.organization_id',$1,true)",[a]);
  assert.deepEqual((await client.query("SELECT vehicle_id FROM public.vehicles ORDER BY vehicle_id")).rows,[{vehicle_id:va}]);
  assert.equal((await client.query("UPDATE public.vehicles SET make='Denied' WHERE vehicle_id=$1",[vb])).rowCount,0);
  assert.equal((await client.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[vb])).rowCount,0);
  assert.equal((await client.query("SELECT 1 FROM public.vehicles WHERE vehicle_id=$1",[legacy])).rowCount,0);
  for(const [sql,args] of [
   ["INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022)",[b,"R"+tag+"X"]],
   ["INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES (NULL,$1,'Test','Test',2022)",["R"+tag+"N"]],
   ["UPDATE public.vehicles SET organization_id=$1 WHERE vehicle_id=$2",[b,va]]
  ]){
   await client.query("SAVEPOINT denied_write");
   await assert.rejects(client.query(sql,args),e=>e.code==="42501");
   await client.query("ROLLBACK TO SAVEPOINT denied_write");await client.query("RELEASE SAVEPOINT denied_write");
  }
  assert.equal((await client.query("UPDATE public.vehicles SET make='Own update' WHERE vehicle_id=$1",[va])).rowCount,1);
  await client.query("SELECT set_config('fmr.organization_id',$1,true)",[b]);
  assert.deepEqual((await client.query("SELECT vehicle_id,make FROM public.vehicles")).rows,[{vehicle_id:vb,make:"Test"}]);
  await client.query("ROLLBACK");
  const reset=(await client.query("SELECT current_user=session_user AS role_reset, NULLIF(current_setting('fmr.organization_id',true),'') IS NULL AS scope_reset")).rows[0];
  assert.deepEqual(reset,{role_reset:true,scope_reset:true});
 }finally{
  if(client){try{await client.query("ROLLBACK");}finally{client.release();}}
  await pool.end();
 }
});

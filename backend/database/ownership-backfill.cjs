"use strict";
const {validateMapping}=require("./ownership-mapping.cjs");
// Test-only rehearsal: always rollback, no commit or staging entry point.
const allowed=new Set(["fleet_master_assignment_test","fleet_master_restore_test","fleet_master_migration_test"]);
async function rehearseBackfill(client,database,mapping){
 if(!allowed.has(database))throw Error("Backfill rehearsal target not permitted");
 await client.query("BEGIN");
 try{
  const identity=(await client.query("SELECT current_database() AS name")).rows[0];
  if(identity.name!==database)throw Error("Unexpected database");
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SELECT pg_advisory_xact_lock(781203)");
  await client.query("LOCK TABLE public.organizations, public.users, public.organization_memberships, public.vehicles, public.vehicle_assignment_history, public.maintenance_records, public.fuel_budget_proposals, public.fuel_budget_items, public.user_sessions IN SHARE ROW EXCLUSIVE MODE");
  const queries={
   organizations:"SELECT organization_id FROM public.organizations",
   users:"SELECT id, employee_id, role, status FROM public.users",
   vehicles:"SELECT vehicle_id, assigned_driver_id, organization_id, assigned_membership_id FROM public.vehicles",
   assignments:"SELECT vehicle_id, driver_employee_id, organization_id, driver_membership_id FROM public.vehicle_assignment_history",
   maintenance:"SELECT vehicle_id, organization_id FROM public.maintenance_records",
   proposals:"SELECT proposal_id, created_by, organization_id, creator_membership_id FROM public.fuel_budget_proposals",
   items:"SELECT proposal_id, vehicle_id, organization_id FROM public.fuel_budget_items"
  };
  const snapshot={};
  for(const [key,sql] of Object.entries(queries))snapshot[key]=(await client.query(sql)).rows;
  const report=validateMapping(snapshot,mapping);
  if(!report.valid)throw Error("Ownership mapping invalid");
  for(const key of ["vehicles","assignments","maintenance","proposals","items"])if(snapshot[key].some(r=>r.organization_id!==null))throw Error("Already scoped records require separate review");
  const owners=new Map(mapping.users.map(r=>[r.id,r.organizationId]));
  const members=(await client.query("SELECT membership_id,organization_id,user_id,employee_id,role,status FROM public.organization_memberships")).rows;
  const byUser=new Map(),byEmployee=new Map();
  for(const user of snapshot.users){
   const org=owners.get(String(user.id));
   const m=members.find(r=>String(r.user_id)===String(user.id)&&r.organization_id===org);
   if(!m||m.employee_id!==user.employee_id||m.role!==user.role||m.status!==user.status)throw Error("Reviewed membership missing or inconsistent");
   byUser.set(String(user.id),m);
   if(user.employee_id!==null)byEmployee.set(user.employee_id,m);
  }
  const result={vehicles:0,assignments:0,maintenance:0,proposals:0,items:0};
  for(const entry of mapping.vehicles){
   const v=snapshot.vehicles.find(r=>String(r.vehicle_id)===entry.id);
   const member=v.assigned_driver_id===null?null:byEmployee.get(v.assigned_driver_id);
   if(v.assigned_driver_id!==null&&!member)throw Error("Driver membership unresolved");
   result.vehicles+=(await client.query("UPDATE public.vehicles SET organization_id=$1,assigned_membership_id=$2 WHERE vehicle_id=$3 AND organization_id IS NULL",[entry.organizationId,member?.membership_id??null,entry.id])).rowCount;
  }
  for(const entry of mapping.users){
   const member=byUser.get(entry.id);
   if(member.employee_id!==null)result.assignments+=(await client.query("UPDATE public.vehicle_assignment_history SET organization_id=$1,driver_membership_id=$2 WHERE driver_employee_id=$3 AND organization_id IS NULL",[entry.organizationId,member.membership_id,member.employee_id])).rowCount;
   result.proposals+=(await client.query("UPDATE public.fuel_budget_proposals SET organization_id=$1,creator_membership_id=$2 WHERE created_by=$3 AND organization_id IS NULL",[entry.organizationId,member.membership_id,entry.id])).rowCount;
  }
  result.maintenance=(await client.query("UPDATE public.maintenance_records m SET organization_id=v.organization_id FROM public.vehicles v WHERE m.vehicle_id=v.vehicle_id AND m.organization_id IS NULL")).rowCount;
  result.items=(await client.query("UPDATE public.fuel_budget_items i SET organization_id=p.organization_id FROM public.fuel_budget_proposals p WHERE i.proposal_id=p.proposal_id AND i.organization_id IS NULL")).rowCount;
  for(const key of Object.keys(result))if(result[key]!==snapshot[key].length)throw Error("Backfill row count mismatch");
  return {rehearsed:true,committed:false,counts:result,sessionChanges:0,membershipChanges:0};
 }finally{await client.query("ROLLBACK");}
}
module.exports={rehearseBackfill};

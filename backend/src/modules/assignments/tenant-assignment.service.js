"use strict";
const {withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
class TenantAssignmentError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Assignment resource not found":code==="INVALID_INPUT"?"Invalid assignment input":"Assignment cannot be completed");this.code=code;}
}
function vehicleId(value){
 if((typeof value!=="number"&&typeof value!=="string")||!/^[1-9]\d*$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>2147483647)throw new TenantAssignmentError("INVALID_INPUT");
 return Number(value);
}
function transaction(pool,access,work){
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager"],effect:"write",businessError:TenantAssignmentError},work);
}
function conflict(){throw new TenantAssignmentError("ASSIGNMENT_CONFLICT");}
async function lockVehicle(client,org,id){
 const {rows}=await client.query("SELECT vehicle_id,status,assigned_driver_id,assigned_membership_id::text AS assigned_membership_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,id]);
 if(rows.length!==1)throw new TenantAssignmentError("NOT_FOUND");
 return rows[0];
}
// Transitional dual-write: existing history still requires the global user employee
// identifier. Never substitute a company employee ID for that foreign key.
// These services remain dormant until legacy constraints and routes are cut over.
async function assignTenantVehicle(pool,access,vehicleIdInput,membershipId){
 const id=vehicleId(vehicleIdInput);
 if(!validOrganizationId(membershipId))throw new TenantAssignmentError("INVALID_INPUT");
 try{
  return await transaction(pool,access,async(client,context)=>{
   const org=context.organizationId;
   const {rows}=await client.query("SELECT u.employee_id AS legacy_employee_id FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.membership_id=$2 AND m.role='Driver' AND m.status='approved' AND u.status='approved' FOR SHARE OF m,u",[org,membershipId]);
   if(rows.length!==1)throw new TenantAssignmentError("NOT_FOUND");
   const legacy=rows[0].legacy_employee_id;
   if(typeof legacy!=="string"||!legacy.trim())conflict();
   // Same lock namespace/key as the legacy assignment service.
   await client.query("SELECT pg_advisory_xact_lock(750001,hashtext($1::text))",[legacy]);
   const v=await lockVehicle(client,org,id);
   if(v.status!=="available"||v.assigned_driver_id!==null||v.assigned_membership_id!==null)conflict();
   // Global legacy custody constraint is transitional; no record details returned.
   const existing=await client.query("SELECT 1 FROM public.vehicles WHERE assigned_driver_id=$1 OR (organization_id=$2 AND assigned_membership_id=$3) LIMIT 1",[legacy,org,membershipId]);
   if(existing.rowCount)conflict();
   const history=await client.query("SELECT 1 FROM public.vehicle_assignment_history WHERE unassigned_at IS NULL AND (vehicle_id=$1 OR driver_employee_id=$2 OR (organization_id=$3 AND driver_membership_id=$4)) LIMIT 1",[id,legacy,org,membershipId]);
   if(history.rowCount)conflict();
   const updated=await client.query("UPDATE public.vehicles SET assigned_driver_id=$3,assigned_membership_id=$4,status='in use',updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND vehicle_id=$2 AND status='available' AND assigned_driver_id IS NULL AND assigned_membership_id IS NULL RETURNING vehicle_id,status,assigned_membership_id::text AS assigned_membership_id",[org,id,legacy,membershipId]);
   if(updated.rowCount!==1)conflict();
   const record=await client.query("INSERT INTO public.vehicle_assignment_history(organization_id,vehicle_id,driver_employee_id,driver_membership_id,assigned_at) VALUES ($1,$2,$3,$4,clock_timestamp()) RETURNING assignment_id::text AS assignment_id",[org,id,legacy,membershipId]);
   return {...updated.rows[0],assignment_id:record.rows[0].assignment_id};
  });
 }catch(error){if(error.code==="23505")conflict();throw error;}
}
async function unassignTenantVehicle(pool,access,vehicleIdInput,expectedAssignmentId,reason="manual"){
 const id=vehicleId(vehicleIdInput);
 if(!validOrganizationId(expectedAssignmentId)||typeof reason!=="string"||!reason.trim()||Array.from(reason.trim()).length>100||/[\x00-\x1f\x7f]/.test(reason.trim()))throw new TenantAssignmentError("INVALID_INPUT");
 return transaction(pool,access,async(client,context)=>{
  const org=context.organizationId,v=await lockVehicle(client,org,id);
  if(v.status!=="in use"||v.assigned_membership_id===null||v.assigned_driver_id===null)conflict();
  const activeTrip=await client.query("SELECT 1 FROM public.trips WHERE organization_id=$1 AND vehicle_id=$2 AND status IN ('dispatched','in progress','return reported') LIMIT 1",[org,id]);
  if(activeTrip.rowCount)conflict();
  // A stale UI must not close a later assignment of the same vehicle.
  const closed=await client.query("UPDATE public.vehicle_assignment_history SET unassigned_at=clock_timestamp(),unassignment_reason=$6 WHERE organization_id=$1 AND vehicle_id=$2 AND driver_membership_id=$3 AND driver_employee_id=$4 AND assignment_id=$5 AND unassigned_at IS NULL RETURNING assignment_id",[org,id,v.assigned_membership_id,v.assigned_driver_id,expectedAssignmentId,reason.trim()]);
  if(closed.rowCount!==1)conflict();
  const updated=await client.query("UPDATE public.vehicles SET assigned_driver_id=NULL,assigned_membership_id=NULL,status='available',updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND vehicle_id=$2 AND status='in use' AND assigned_membership_id=$3 AND assigned_driver_id=$4 RETURNING vehicle_id,status,assigned_membership_id::text AS assigned_membership_id",[org,id,v.assigned_membership_id,v.assigned_driver_id]);
  if(updated.rowCount!==1)conflict();
  return updated.rows[0];
 });
}
module.exports={assignTenantVehicle,unassignTenantVehicle,TenantAssignmentError};

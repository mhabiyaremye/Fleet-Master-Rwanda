"use strict";
const {withTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
class AuthorizedMaintenanceError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Maintenance resource not found":code==="INVALID_INPUT"?"Invalid maintenance input":"Maintenance authorization unavailable");this.code=code;}
}
function invalid(){throw new AuthorizedMaintenanceError("INVALID_INPUT");}
function conflict(){throw new AuthorizedMaintenanceError("MAINTENANCE_CONFLICT");}
function integer(value,min){
 if((typeof value!=="number"&&typeof value!=="string")||!/^(0|[1-9]\d*)$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>2147483647)invalid();
 return Number(value);
}
// Only starts work from an approved request on an unassigned vehicle.
// Active custody must be released separately. No expense is booked here.
async function startAuthorizedMaintenance(pool,access,vehicleId,requestId,input){
 const id=integer(vehicleId,1),odometer=integer(input?.odometer_reading,0);
 if(!validOrganizationId(requestId))invalid();
 try{
  return await withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:["Fleet Manager"]},async(client,ctx)=>{
   const org=ctx.organizationId;
   const {rows:[v]}=await client.query("SELECT status,current_odometer,assigned_driver_id,assigned_membership_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,id]);
   if(!v)throw new AuthorizedMaintenanceError("NOT_FOUND");
   if(!["available","out of service"].includes(v.status)||v.assigned_driver_id!==null||v.assigned_membership_id!==null||odometer<v.current_odometer)conflict();
   const {rows:[r]}=await client.query("SELECT status,approved_amount,justification FROM public.maintenance_financial_requests WHERE organization_id=$1 AND vehicle_id=$2 AND request_id=$3 FOR UPDATE",[org,id,requestId]);
   if(!r)throw new AuthorizedMaintenanceError("NOT_FOUND");
   if(r.status!=="approved"||r.approved_amount===null)conflict();
   const used=await client.query("SELECT 1 FROM public.maintenance_records WHERE financial_request_id=$1 LIMIT 1",[requestId]);
   if(used.rowCount)conflict();
   const active=await client.query("SELECT 1 FROM public.maintenance_records WHERE vehicle_id=$1 AND status='in progress' LIMIT 1",[id]);
   const custody=await client.query("SELECT 1 FROM public.vehicle_assignment_history WHERE vehicle_id=$1 AND unassigned_at IS NULL LIMIT 1",[id]);
   if(active.rowCount||custody.rowCount)conflict();
   const record=await client.query(
    "INSERT INTO public.maintenance_records(organization_id,vehicle_id,financial_request_id,started_by_membership_id,maintenance_type,description,maintenance_date,odometer_reading,cost) VALUES ($1,$2,$3,$4,'Authorized maintenance',$5,(clock_timestamp() AT TIME ZONE 'Africa/Kigali')::date,$6,0) RETURNING maintenance_id,vehicle_id,financial_request_id::text AS financial_request_id,status,cost",
    [org,id,requestId,ctx.membershipId,r.justification,odometer]);
   const updated=await client.query("UPDATE public.vehicles SET status='maintenance',current_odometer=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2 RETURNING vehicle_id,status",[org,id,odometer]);
   if(updated.rowCount!==1)conflict();
   return {maintenance:record.rows[0],vehicle:updated.rows[0],approved_amount:r.approved_amount};
  });
 }catch(error){if(error.code==="23505")conflict();throw error;}
}
module.exports={startAuthorizedMaintenance,AuthorizedMaintenanceError};

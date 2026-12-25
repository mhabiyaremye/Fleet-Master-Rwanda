"use strict";
const {withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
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
  return await withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager"],effect:"write",businessError:AuthorizedMaintenanceError},async(client,ctx)=>{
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
function boundedNote(value,max){
 if(typeof value!=="string"||!value.trim()||Array.from(value.trim()).length>max||value.includes("\x00"))invalid();
 return value.trim();
}
function exactCost(value){
 if(typeof value!=="string"||!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value))invalid();
 const [whole,fraction=""]=value.split(".");
 return {decimal:whole+"."+fraction.padEnd(2,"0"),cents:BigInt(whole)*100n+BigInt(fraction.padEnd(2,"0"))};
}
function fleetTransaction(pool,access,work){
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager"],effect:"write",businessError:AuthorizedMaintenanceError},work);
}
async function lockExecution(client,org,vehicleId,maintenanceId){
 const {rows:[vehicle]}=await client.query("SELECT status,current_odometer,assigned_driver_id,assigned_membership_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,vehicleId]);
 if(!vehicle)throw new AuthorizedMaintenanceError("NOT_FOUND");
 const {rows:[record]}=await client.query("SELECT maintenance_id,status,odometer_reading,cost,financial_request_id,completed_at,completed_by_membership_id,ready_confirmed_at FROM public.maintenance_records WHERE organization_id=$1 AND vehicle_id=$2 AND maintenance_id=$3 FOR UPDATE",[org,vehicleId,maintenanceId]);
 if(!record)throw new AuthorizedMaintenanceError("NOT_FOUND");
 if(vehicle.status!=="maintenance"||vehicle.assigned_driver_id!==null||vehicle.assigned_membership_id!==null||record.financial_request_id===null)conflict();
 const custody=await client.query("SELECT 1 FROM public.vehicle_assignment_history WHERE vehicle_id=$1 AND unassigned_at IS NULL LIMIT 1",[vehicleId]);
 if(custody.rowCount)conflict();
 return {vehicle,record};
}
// Record the final declared cost, not a payment or proof that an invoice is genuine.
async function completeAuthorizedMaintenance(pool,access,vehicleId,maintenanceId,input){
 const id=integer(vehicleId,1),recordId=integer(maintenanceId,1),odometer=integer(input?.odometer_reading,0);
 const cost=exactCost(input?.actual_cost),note=boundedNote(input?.completion_note,2000);
 const invoice=input?.invoice_reference==null?null:boundedNote(input.invoice_reference,200);
 if(cost.cents>0n&&!invoice)invalid();
 return fleetTransaction(pool,access,async(client,ctx)=>{
  const org=ctx.organizationId,{vehicle,record}=await lockExecution(client,org,id,recordId);
  if(record.status!=="in progress"||record.completed_at!==null||odometer<Math.max(vehicle.current_odometer,record.odometer_reading))conflict();
  const {rows:[approval]}=await client.query("SELECT status,approved_amount FROM public.maintenance_financial_requests WHERE organization_id=$1 AND vehicle_id=$2 AND request_id=$3 FOR SHARE",[org,id,record.financial_request_id]);
  if(!approval||approval.status!=="approved"||approval.approved_amount===null||cost.cents>exactCost(approval.approved_amount).cents)conflict();
  const result=await client.query("UPDATE public.maintenance_records SET status='completed',cost=$4,odometer_reading=$5,completion_note=$6,invoice_reference=$7,completed_by_membership_id=$8,completed_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2 AND maintenance_id=$3 AND status='in progress' RETURNING maintenance_id,status,cost,odometer_reading,completed_at,completed_by_membership_id::text AS completed_by_membership_id",[org,id,recordId,cost.decimal,odometer,note,invoice,ctx.membershipId]);
  if(result.rowCount!==1)conflict();
  const updated=await client.query("UPDATE public.vehicles SET current_odometer=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2 RETURNING vehicle_id,status",[org,id,odometer]);
  if(updated.rowCount!==1)conflict();
  return {maintenance:result.rows[0],vehicle:updated.rows[0]};
 });
}
async function confirmAuthorizedMaintenanceReady(pool,access,vehicleId,maintenanceId,input){
 const id=integer(vehicleId,1),recordId=integer(maintenanceId,1);
 const note=boundedNote(input?.readiness_note,2000);
 if(input?.safety_confirmed!==true)invalid();
 return fleetTransaction(pool,access,async(client,ctx)=>{
  const org=ctx.organizationId,{record}=await lockExecution(client,org,id,recordId);
  if(record.status!=="completed"||record.completed_at===null||record.completed_by_membership_id===null||record.ready_confirmed_at!==null)conflict();
  const latest=await client.query("SELECT maintenance_id FROM public.maintenance_records WHERE vehicle_id=$1 AND status<>'cancelled' ORDER BY created_at DESC,maintenance_id DESC LIMIT 1",[id]);
  if(latest.rows[0]?.maintenance_id!==recordId)conflict();
  const active=await client.query("SELECT 1 FROM public.maintenance_records WHERE vehicle_id=$1 AND status='in progress' LIMIT 1",[id]);
  if(active.rowCount)conflict();
  const result=await client.query("UPDATE public.maintenance_records SET ready_confirmed_at=clock_timestamp(),ready_by_membership_id=$4,readiness_note=$5 WHERE organization_id=$1 AND vehicle_id=$2 AND maintenance_id=$3 AND ready_confirmed_at IS NULL RETURNING maintenance_id,status,ready_confirmed_at,ready_by_membership_id::text AS ready_by_membership_id",[org,id,recordId,ctx.membershipId,note]);
  if(result.rowCount!==1)conflict();
  const updated=await client.query("UPDATE public.vehicles SET status='available',updated_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2 RETURNING vehicle_id,status",[org,id]);
  if(updated.rowCount!==1)conflict();
  return {maintenance:result.rows[0],vehicle:updated.rows[0]};
 });
}
module.exports={startAuthorizedMaintenance,completeAuthorizedMaintenance,confirmAuthorizedMaintenanceReady,AuthorizedMaintenanceError};


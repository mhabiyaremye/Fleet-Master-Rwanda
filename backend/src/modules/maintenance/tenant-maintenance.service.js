"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
class TenantMaintenanceError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Vehicle not found":code==="INVALID_INPUT"?"Invalid maintenance input":"Maintenance operation cannot be completed");this.code=code;}
}
function integer(value,min,max){
 if((typeof value!=="number"&&typeof value!=="string")||!/^(0|[1-9]\d*)$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)throw new TenantMaintenanceError("INVALID_INPUT");
 return Number(value);
}
function transaction(pool,access,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:["Fleet Manager"]},work);
}
async function getVehicle(client,org,id,lock=false){
 const {rows}=await client.query("SELECT vehicle_id,status,assigned_driver_id,assigned_membership_id::text AS assigned_membership_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2"+(lock?" FOR UPDATE":""),[org,id]);
 if(rows.length!==1)throw new TenantMaintenanceError("NOT_FOUND");
 return rows[0];
}
function conflict(){throw new TenantMaintenanceError("MAINTENANCE_CONFLICT");}
async function listTenantMaintenance(pool,access,vehicleId,{after=0,limit=50}={}){
 const id=integer(vehicleId,1,2147483647),cursor=integer(after,0,2147483647),size=integer(limit,1,100);
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager"],effect:"read",businessError:TenantMaintenanceError},async(client,ctx)=>{
  await getVehicle(client,ctx.organizationId,id);
  const {rows}=await client.query("SELECT maintenance_id,vehicle_id,maintenance_type,description,maintenance_date,odometer_reading,cost,status,created_at,completed_at,ready_confirmed_at FROM public.maintenance_records WHERE organization_id=$1 AND vehicle_id=$2 AND maintenance_id>$3 ORDER BY maintenance_id LIMIT $4",[ctx.organizationId,id,cursor,size+1]);
  const records=rows.slice(0,size);
  return {records,nextCursor:rows.length>size?records.at(-1).maintenance_id:null};
 });
}
// Safety withdrawal does not create a repair order or authorize any expenditure.
// Dormant until coordinated tenant cutover and safety release workflow.
async function withdrawUnsafeVehicle(pool,access,vehicleId,reason){
 const id=integer(vehicleId,1,2147483647);
 if(typeof reason!=="string"||!reason.trim()||Array.from(reason.trim()).length>2000||reason.includes("\x00"))throw new TenantMaintenanceError("INVALID_INPUT");
 return transaction(pool,access,async(client,ctx)=>{
  const org=ctx.organizationId,v=await getVehicle(client,org,id,true);
  if(!["available","in use"].includes(v.status))conflict();
  const active=await client.query("SELECT 1 FROM public.maintenance_records WHERE vehicle_id=$1 AND status='in progress' LIMIT 1",[id]);
  if(active.rowCount)conflict();
  const history=await client.query("SELECT assignment_id::text AS assignment_id,organization_id::text AS organization_id,driver_membership_id::text AS driver_membership_id,driver_employee_id FROM public.vehicle_assignment_history WHERE vehicle_id=$1 AND unassigned_at IS NULL FOR UPDATE",[id]);
  let closedId=null;
  if(v.status==="in use"){
   const h=history.rows[0];
   if(history.rowCount!==1||!v.assigned_driver_id||!v.assigned_membership_id||h.organization_id!==org||h.driver_membership_id!==v.assigned_membership_id||h.driver_employee_id!==v.assigned_driver_id)conflict();
   const closed=await client.query("UPDATE public.vehicle_assignment_history SET unassigned_at=GREATEST(clock_timestamp(),assigned_at),unassignment_reason='safety withdrawal' WHERE organization_id=$1 AND vehicle_id=$2 AND assignment_id=$3 AND unassigned_at IS NULL RETURNING assignment_id::text AS assignment_id",[org,id,h.assignment_id]);
   if(closed.rowCount!==1)conflict();
   closedId=closed.rows[0].assignment_id;
  }else if(v.assigned_driver_id!==null||v.assigned_membership_id!==null||history.rowCount!==0)conflict();
  const updated=await client.query("UPDATE public.vehicles SET status='out of service',assigned_driver_id=NULL,assigned_membership_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND vehicle_id=$2 RETURNING vehicle_id,status",[org,id]);
  if(updated.rowCount!==1)conflict();
  // Safety takes precedence over trip workflow; retain financial history.
  await client.query("UPDATE public.trips SET status='interrupted' WHERE organization_id=$1 AND vehicle_id=$2 AND status IN ('dispatched','in progress','return reported')",[org,id]);
  const event=await client.query("INSERT INTO public.vehicle_safety_withdrawals(organization_id,vehicle_id,recorded_by_membership_id,reason,previous_status,closed_assignment_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING withdrawal_id::text AS withdrawal_id,withdrawn_at",[org,id,ctx.membershipId,reason.trim(),v.status,closedId]);
  return {...updated.rows[0],...event.rows[0],closed_assignment_id:closedId};
 });
}
module.exports={listTenantMaintenance,withdrawUnsafeVehicle,TenantMaintenanceError};

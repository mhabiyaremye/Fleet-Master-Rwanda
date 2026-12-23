"use strict";
const {withTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {withOpaqueTenantTransaction}=require("../../middleware/opaque-tenant-transaction.js");
class VehicleInputError extends Error {
 constructor(){super("Invalid vehicle details");this.code="INVALID_VEHICLE_INPUT";}
}
class VehicleConflictError extends Error {
 constructor(){super("Vehicle registration could not be accepted");this.code="VEHICLE_CONFLICT";}
}
function integer(value,min,max){
 if(typeof value!=="number"&&typeof value!=="string")return null;
 if(!/^(0|[1-9]\d*)$/.test(String(value)))return null;
 const n=Number(value);return Number.isSafeInteger(n)&&n>=min&&n<=max?n:null;
}
function text(value){
 if(typeof value!=="string")return null;
 const clean=value.trim();
 return clean&&Array.from(clean).length<=20&&!/[\x00-\x1f\x7f]/.test(clean)?clean:null;
}
function validateVehicle(input){
 if(!input||typeof input!=="object"||Array.isArray(input))throw new VehicleInputError();
 const plate=text(input.plate_number),make=text(input.make),model=text(input.model);
 const year=integer(input.year,1980,new Date().getUTCFullYear()+1);
 const odometer=integer(input.current_odometer,0,2147483647);
 if(!plate||!make||!model||year===null||odometer===null)throw new VehicleInputError();
 return {plate,make,model,year,odometer};
}
// Internal service authorization: the disposable candidate accepts only the
// original method-bound opaque preflight grant. No JWT or copied-access fallback.
function fleetTransaction(pool,access,effect,work){
 const allowedRoles=["Fleet Manager"];
 if(candidateEnabled())return withOpaqueTenantTransaction(pool,access,{allowedRoles,effect,touch:true},work);
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles},work);
}
const projection="v.vehicle_id,v.plate_number,v.make,v.model,v.year,v.current_odometer,v.status,v.assigned_membership_id::text AS assigned_membership_id,v.created_at,v.updated_at,(SELECT h.assignment_id::text FROM public.vehicle_assignment_history h WHERE h.organization_id=v.organization_id AND h.vehicle_id=v.vehicle_id AND h.driver_membership_id=v.assigned_membership_id AND h.unassigned_at IS NULL) AS assignment_id";
async function listTenantVehicles(pool,access,{after=0,limit=50}={}){
 const cursor=integer(after,0,2147483647),size=integer(limit,1,100);
 if(cursor===null||size===null)throw new VehicleInputError();
 return fleetTransaction(pool,access,"read",async(client,context)=>{
  const {rows}=await client.query(
   "SELECT "+projection+" FROM public.vehicles v WHERE v.organization_id=$1 AND v.vehicle_id>$2 ORDER BY v.vehicle_id LIMIT $3",
   [context.organizationId,cursor,size+1]);
  const hasMore=rows.length>size,vehicles=rows.slice(0,size);
  return {vehicles,nextCursor:hasMore?vehicles.at(-1).vehicle_id:null};
 });
}
async function getTenantVehicle(pool,access,vehicleId){
 const id=integer(vehicleId,1,2147483647);
 if(id===null)throw new VehicleInputError();
 return fleetTransaction(pool,access,"read",async(client,context)=>{
  const {rows}=await client.query("SELECT "+projection+" FROM public.vehicles v WHERE v.organization_id=$1 AND v.vehicle_id=$2",[context.organizationId,id]);
  return rows[0]??null;
 });
}
async function createTenantVehicle(pool,access,input){
 const v=validateVehicle(input);
 return fleetTransaction(pool,access,"write",async(client,context)=>{
  const result=await client.query(
   "INSERT INTO public.vehicles(organization_id,plate_number,make,model,year,current_odometer) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (plate_number) DO NOTHING RETURNING vehicle_id,plate_number,make,model,year,current_odometer,status",
   [context.organizationId,v.plate,v.make,v.model,v.year,v.odometer]);
  if(result.rowCount!==1)throw new VehicleConflictError();
  return result.rows[0];
 });
}
module.exports={listTenantVehicles,getTenantVehicle,createTenantVehicle,validateVehicle,VehicleInputError,VehicleConflictError};

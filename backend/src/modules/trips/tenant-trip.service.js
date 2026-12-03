"use strict";
const {withTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
class TripError extends Error {
 constructor(code){super(code==="NOT_FOUND"?"Trip resource not found":code==="INVALID_INPUT"?"Invalid trip details":"Trip cannot be planned");this.code=code;}
}
function invalid(){throw new TripError("INVALID_INPUT");}
function conflict(){throw new TripError("TRIP_CONFLICT");}
function text(value){
 if(typeof value!=="string"||!value.trim()||Array.from(value.trim()).length>200||value.includes("\x00"))invalid();
 return value.trim();
}
function date(value){
 if(typeof value!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))invalid();
 const d=new Date(value+"T00:00:00Z");
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)invalid();
 return value;
}
function integer(value){
 if(!["number","string"].includes(typeof value)||!/^[1-9]\d*$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>2147483647)invalid();
 return Number(value);
}
function validateTrip(input){
 const vehicle=integer(input?.vehicle_id),driver=input?.driver_membership_id,assignment=input?.assignment_id;
 if(!validOrganizationId(driver)||!validOrganizationId(assignment))invalid();
 const departure=date(input.departure_date),returnDate=date(input.return_date);
 if(returnDate<departure)invalid();
 const budget=input.estimated_budget;
 if(typeof budget!=="string"||!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(budget))invalid();
 return {vehicle,driver,assignment,departure,returnDate,budget,purpose:text(input.purpose),origin:text(input.origin),destination:text(input.destination)};
}
function transaction(pool,access,roles,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);
}
const fields="trip_id::text AS trip_id,vehicle_id,driver_membership_id::text AS driver_membership_id,assignment_id::text AS assignment_id,planned_by_membership_id::text AS planned_by_membership_id,purpose,origin,destination,departure_date::text AS departure_date,return_date::text AS return_date,estimated_budget,status,planned_at";
async function createTenantTrip(pool,access,input){
 const t=validateTrip(input);
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId;
  // Serialize planning for this driver, then lock current vehicle custody.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('fmr.trip.driver:'||$1::text,0))",[t.driver]);
  const {rows:[v]}=await client.query("SELECT status,assigned_membership_id::text AS driver,assigned_driver_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,t.vehicle]);
  if(!v)throw new TripError("NOT_FOUND");
  const driver=await client.query("SELECT u.employee_id FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.membership_id=$2 AND m.role='Driver' AND m.status='approved' AND u.status='approved' FOR SHARE OF m,u",[org,t.driver]);
  if(driver.rowCount!==1)throw new TripError("NOT_FOUND");
  if(v.status!=="in use"||v.driver!==t.driver||!v.assigned_driver_id||v.assigned_driver_id!==driver.rows[0].employee_id)conflict();
  const active=await client.query("SELECT assignment_id FROM public.vehicle_assignment_history WHERE organization_id=$1 AND vehicle_id=$2 AND driver_membership_id=$3 AND assignment_id=$4 AND driver_employee_id=$5 AND unassigned_at IS NULL FOR SHARE",[org,t.vehicle,t.driver,t.assignment,v.assigned_driver_id]);
  if(active.rowCount!==1)conflict();
  const overlapping=await client.query("SELECT 1 FROM public.trips WHERE organization_id=$1 AND status='planned' AND (vehicle_id=$2 OR driver_membership_id=$3) AND departure_date<=$5::date AND return_date>=$4::date LIMIT 1",[org,t.vehicle,t.driver,t.departure,t.returnDate]);
  if(overlapping.rowCount)conflict();
  const result=await client.query("INSERT INTO public.trips(organization_id,vehicle_id,driver_membership_id,assignment_id,planned_by_membership_id,purpose,origin,destination,departure_date,return_date,estimated_budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING "+fields,[org,t.vehicle,t.driver,t.assignment,ctx.membershipId,t.purpose,t.origin,t.destination,t.departure,t.returnDate,t.budget]);
  return result.rows[0];
 });
}
async function listTenantTrips(pool,access,{after="0",limit=50}={}){
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return transaction(pool,access,["Fleet Manager","Driver"],async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+fields+" FROM public.trips WHERE organization_id=$1 AND trip_id>$2 AND ($3::boolean OR driver_membership_id=$4) ORDER BY trip_id LIMIT $5",[ctx.organizationId,after,ctx.role==="Fleet Manager",ctx.membershipId,limit+1]);
  const trips=rows.slice(0,limit);return {trips,nextCursor:rows.length>limit?trips.at(-1).trip_id:null};
 });
}
async function getTenantTrip(pool,access,tripId){
 if(!validOrganizationId(tripId))invalid();
 return transaction(pool,access,["Fleet Manager","Driver"],async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+fields+" FROM public.trips WHERE organization_id=$1 AND trip_id=$2 AND ($3::boolean OR driver_membership_id=$4)",[ctx.organizationId,tripId,ctx.role==="Fleet Manager",ctx.membershipId]);
  return rows[0]??null;
 });
}
module.exports={createTenantTrip,listTenantTrips,getTenantTrip,validateTrip,TripError};

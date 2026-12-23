"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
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
  const overlapping=await client.query("SELECT 1 FROM public.trips WHERE organization_id=$1 AND status IN ('planned','submitted','authorized','dispatched','in progress','return reported') AND (vehicle_id=$2 OR driver_membership_id=$3) AND departure_date<=$5::date AND return_date>=$4::date LIMIT 1",[org,t.vehicle,t.driver,t.departure,t.returnDate]);
  if(overlapping.rowCount)conflict();
  const result=await client.query("INSERT INTO public.trips(organization_id,vehicle_id,driver_membership_id,assignment_id,planned_by_membership_id,purpose,origin,destination,departure_date,return_date,estimated_budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING "+fields,[org,t.vehicle,t.driver,t.assignment,ctx.membershipId,t.purpose,t.origin,t.destination,t.departure,t.returnDate,t.budget]);
  return result.rows[0];
 });
}
async function listTenantTrips(pool,access,{after="0",limit=50}={}){
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager","Driver","Finance Manager"],effect:"read",businessError:TripError},async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+fields+" FROM public.trips WHERE organization_id=$1 AND trip_id>$2 AND ($3::text=\'Fleet Manager\' OR ($3::text=\'Driver\' AND driver_membership_id=$4) OR ($3::text=\'Finance Manager\' AND status NOT IN (\'planned\',\'cancelled\'))) ORDER BY trip_id LIMIT $5",[ctx.organizationId,after,ctx.role,ctx.membershipId,limit+1]);
  const trips=rows.slice(0,limit);return {trips,nextCursor:rows.length>limit?trips.at(-1).trip_id:null};
 });
}
async function getTenantTrip(pool,access,tripId){
 if(!validOrganizationId(tripId))invalid();
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager","Driver","Finance Manager"],effect:"read",businessError:TripError},async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+fields+" FROM public.trips WHERE organization_id=$1 AND trip_id=$2 AND ($3::text=\'Fleet Manager\' OR ($3::text=\'Driver\' AND driver_membership_id=$4) OR ($3::text=\'Finance Manager\' AND status NOT IN (\'planned\',\'cancelled\')))",[ctx.organizationId,tripId,ctx.role,ctx.membershipId]);
  return rows[0]??null;
 });
}
function note(value){
 if(typeof value!=="string"||!value.trim()||Array.from(value.trim()).length>2000||value.includes("\x00"))invalid();
 return value.trim();
}
function money(value){
 if(typeof value!=="string"||!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(value))invalid();
 const [a,b=""]=value.split(".");return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));
}
async function lockedTrip(client,org,tripId){
 const {rows:[t]}=await client.query("SELECT "+fields+" FROM public.trips WHERE organization_id=$1 AND trip_id=$2 FOR UPDATE",[org,tripId]);
 if(!t)throw new TripError("NOT_FOUND");return t;
}
async function submitTenantTrip(pool,access,tripId){
 if(!validOrganizationId(tripId))invalid();
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockedTrip(client,org,tripId);
  if(t.status!=="planned")conflict();
  await client.query("INSERT INTO public.trip_authorizations(trip_id,organization_id,submitted_by_membership_id,requested_amount) VALUES ($1,$2,$3,$4)",[tripId,org,ctx.membershipId,t.estimated_budget]);
  const {rows:[r]}=await client.query("UPDATE public.trips SET status='submitted' WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId]);return r;
 });
}
async function decideTenantTrip(pool,access,tripId,input){
 if(!validOrganizationId(tripId)||!["approved","rejected"].includes(input?.decision))invalid();
 const reason=note(input.decision_note),approved=input.decision==="approved"?money(input.approved_amount):null;
 if(input.decision==="rejected"&&input.approved_amount!=null)invalid();
 return transaction(pool,access,["Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockedTrip(client,org,tripId);
  if(t.status!=="submitted"||t.planned_by_membership_id===ctx.membershipId)conflict();
  const {rows:[a]}=await client.query("SELECT submitted_by_membership_id::text AS submitter,requested_amount,decision FROM public.trip_authorizations WHERE organization_id=$1 AND trip_id=$2 FOR UPDATE",[org,tripId]);
  if(!a||a.decision!==null||a.submitter===ctx.membershipId||money(a.requested_amount)!==money(t.estimated_budget))conflict();
  if(approved!==null&&approved>money(a.requested_amount))invalid();
  const result=await client.query("UPDATE public.trip_authorizations SET decision=$3,decided_by_membership_id=$4,decided_at=clock_timestamp(),approved_amount=$5,decision_note=$6 WHERE organization_id=$1 AND trip_id=$2 AND decision IS NULL RETURNING approved_amount",[org,tripId,input.decision,ctx.membershipId,input.approved_amount??null,reason]);
  if(result.rowCount!==1)conflict();
  const {rows:[r]}=await client.query("UPDATE public.trips SET status=$3 WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId,input.decision==="approved"?"authorized":"rejected"]);return {...r,approved_amount:result.rows[0].approved_amount};
 });
}
async function dispatchTenantTrip(pool,access,tripId,input){
 if(!validOrganizationId(tripId)||input?.safety_confirmed!==true)invalid();
 const reason=note(input.readiness_note),reading=input.starting_odometer;
 if(typeof reading!=="number"||!Number.isInteger(reading)||reading<0||reading>2147483647)invalid();
 try{return await transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId;
  // Read immutable identifiers, then vehicle-first lock order shared with custody/safety.
  const {rows:[ref]}=await client.query("SELECT vehicle_id FROM public.trips WHERE organization_id=$1 AND trip_id=$2",[org,tripId]);
  if(!ref)throw new TripError("NOT_FOUND");
  const {rows:[v]}=await client.query("SELECT status,current_odometer,assigned_driver_id,assigned_membership_id::text AS driver FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,ref.vehicle_id]);
  const t=await lockedTrip(client,org,tripId);
  if(!v||t.vehicle_id!==ref.vehicle_id||t.status!=="authorized"||v.status!=="in use"||v.driver!==t.driver_membership_id||reading<v.current_odometer)conflict();
  const auth=await client.query("SELECT 1 FROM public.trip_authorizations WHERE organization_id=$1 AND trip_id=$2 AND decision='approved' AND approved_amount IS NOT NULL AND requested_amount=$3 FOR SHARE",[org,tripId,t.estimated_budget]);
  const custody=await client.query("SELECT 1 FROM public.vehicle_assignment_history h JOIN public.organization_memberships m ON m.organization_id=h.organization_id AND m.membership_id=h.driver_membership_id JOIN public.users u ON u.id=m.user_id WHERE h.organization_id=$1 AND h.vehicle_id=$2 AND h.assignment_id=$3 AND h.driver_membership_id=$4 AND h.driver_employee_id=$5 AND h.unassigned_at IS NULL AND m.role='Driver' AND m.status='approved' AND u.status='approved' AND u.employee_id=h.driver_employee_id FOR SHARE OF h,m,u",[org,t.vehicle_id,t.assignment_id,t.driver_membership_id,v.assigned_driver_id]);
  const active=await client.query("SELECT 1 FROM public.maintenance_records WHERE vehicle_id=$1 AND status='in progress' LIMIT 1",[t.vehicle_id]);
  const scheduled=await client.query("SELECT (clock_timestamp() AT TIME ZONE 'Africa/Kigali')::date BETWEEN $1::date AND $2::date AS valid",[t.departure_date,t.return_date]);
  if(auth.rowCount!==1||custody.rowCount!==1||active.rowCount||!scheduled.rows[0].valid)conflict();
  await client.query("INSERT INTO public.trip_dispatches(trip_id,organization_id,dispatched_by_membership_id,starting_odometer,readiness_note) VALUES ($1,$2,$3,$4,$5)",[tripId,org,ctx.membershipId,reading,reason]);
  await client.query("UPDATE public.vehicles SET current_odometer=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2",[org,t.vehicle_id,reading]);
  const {rows:[r]}=await client.query("UPDATE public.trips SET status='dispatched' WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId]);return r;
 });}catch(e){if(e.code==="23505")conflict();throw e;}
}
async function lockTripVehicle(client,org,tripId){
 const {rows:[ref]}=await client.query("SELECT vehicle_id FROM public.trips WHERE organization_id=$1 AND trip_id=$2",[org,tripId]);
 if(!ref)throw new TripError("NOT_FOUND");
 const {rows:[v]}=await client.query("SELECT status,current_odometer,assigned_membership_id::text AS driver,assigned_driver_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,ref.vehicle_id]);
 const t=await lockedTrip(client,org,tripId);
 if(!v||t.vehicle_id!==ref.vehicle_id)conflict();
 return {t,v};
}
async function currentCustody(client,org,t,v){
 if(v.status!=="in use"||v.driver!==t.driver_membership_id||!v.assigned_driver_id)conflict();
 const a=await client.query("SELECT 1 FROM public.vehicle_assignment_history WHERE organization_id=$1 AND vehicle_id=$2 AND assignment_id=$3 AND driver_membership_id=$4 AND driver_employee_id=$5 AND unassigned_at IS NULL FOR SHARE",[org,t.vehicle_id,t.assignment_id,t.driver_membership_id,v.assigned_driver_id]);
 if(a.rowCount!==1)conflict();
}
async function acknowledgeTenantTrip(pool,access,tripId){
 if(!validOrganizationId(tripId))invalid();
 return transaction(pool,access,["Driver"],async(client,ctx)=>{
  const org=ctx.organizationId,{t,v}=await lockTripVehicle(client,org,tripId);
  if(t.driver_membership_id!==ctx.membershipId)throw new TripError("NOT_FOUND");
  if(t.status!=="dispatched")conflict();
  await currentCustody(client,org,t,v);
  await client.query("INSERT INTO public.trip_execution(trip_id,organization_id,driver_membership_id) VALUES ($1,$2,$3)",[tripId,org,ctx.membershipId]);
  return (await client.query("UPDATE public.trips SET status='in progress' WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId])).rows[0];
 });
}
async function reportTenantTripReturn(pool,access,tripId,input){
 if(!validOrganizationId(tripId)||!Number.isInteger(input?.final_odometer)||input.final_odometer<0||input.final_odometer>2147483647)invalid();
 const reason=note(input.return_note);
 return transaction(pool,access,["Driver"],async(client,ctx)=>{
  const org=ctx.organizationId,{t,v}=await lockTripVehicle(client,org,tripId);
  if(t.driver_membership_id!==ctx.membershipId)throw new TripError("NOT_FOUND");
  if(t.status!=="in progress"||input.final_odometer<v.current_odometer)conflict();
  await currentCustody(client,org,t,v);
  const result=await client.query("UPDATE public.trip_execution SET returned_at=clock_timestamp(),final_odometer=$3,return_note=$4 WHERE organization_id=$1 AND trip_id=$2 AND returned_at IS NULL RETURNING trip_id",[org,tripId,input.final_odometer,reason]);
  if(result.rowCount!==1)conflict();
  return (await client.query("UPDATE public.trips SET status='return reported' WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId])).rows[0];
 });
}
async function completeTenantTrip(pool,access,tripId,input){
 if(!validOrganizationId(tripId))invalid();
 const reason=note(input?.completion_note);
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,{t,v}=await lockTripVehicle(client,org,tripId);
  if(t.status!=="return reported"||t.driver_membership_id===ctx.membershipId)conflict();
  await currentCustody(client,org,t,v);
  const {rows:[e]}=await client.query("SELECT final_odometer,returned_at,completed_at FROM public.trip_execution WHERE organization_id=$1 AND trip_id=$2 FOR UPDATE",[org,tripId]);
  if(!e||!e.returned_at||e.completed_at||e.final_odometer<v.current_odometer)conflict();
  await client.query("UPDATE public.trip_execution SET completed_at=clock_timestamp(),completed_by_membership_id=$3,completion_note=$4 WHERE organization_id=$1 AND trip_id=$2",[org,tripId,ctx.membershipId,reason]);
  await client.query("UPDATE public.vehicles SET current_odometer=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND vehicle_id=$2",[org,t.vehicle_id,e.final_odometer]);
  return (await client.query("UPDATE public.trips SET status='completed' WHERE organization_id=$1 AND trip_id=$2 RETURNING "+fields,[org,tripId])).rows[0];
 });
}
module.exports={createTenantTrip,listTenantTrips,getTenantTrip,validateTrip,submitTenantTrip,decideTenantTrip,dispatchTenantTrip,acknowledgeTenantTrip,reportTenantTripReturn,completeTenantTrip,TripError};

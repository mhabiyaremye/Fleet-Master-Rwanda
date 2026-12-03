"use strict";
const express=require("express");
const pool=require("../../config/database.js");
const {authenticateTenant}=require("../../middleware/tenant-authentication.js");
const {resolveOrganizationContext}=require("../../middleware/organization-context.js");
const vehicles=require("../vehicles/tenant-vehicle.service.js");
const employees=require("../accounts/tenant-employee.service.js");
const custody=require("../assignments/tenant-assignment.service.js");
const trips=require("../trips/tenant-trip.service.js");
const expenses=require("../trips/trip-expense.service.js");
const router=express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(authenticateTenant);
// Preflight separates expired/revoked session (401) from role denial (403).
// Every service independently rechecks live authority inside its transaction.
router.use(async(req,res,next)=>{
 try{
  const a=req.tenantAccess,ctx=await resolveOrganizationContext(pool,a.identity,a.organizationId);
  if(!ctx)return res.status(401).json({success:false,code:"INVALID_TENANT_SESSION"});
  await pool.query("UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=$1 AND user_id=$2 AND organization_id=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes' AND last_activity_at<clock_timestamp()-interval '1 minute'",[a.identity.sid,a.identity.userId,a.organizationId]);
  next();
 }catch{res.status(500).json({success:false,code:"AUTHENTICATION_FAILED"});}
});
function page(req,vehicle=false){
 const after=req.query.after??"0",limit=req.query.limit??"50";
 if(typeof after!=="string"||!/^(0|[1-9]\d{0,18})$/.test(after)||typeof limit!=="string"||!/^[1-9]\d{0,2}$/.test(limit)||Number(limit)>100)throw Object.assign(Error("Invalid pagination"),{code:"INVALID_INPUT"});
 return {after:vehicle?Number(after):after,limit:Number(limit)};
}
function endpoint(work,{status=200,key=null}={}){
 return async(req,res)=>{
  try{
   const data=await work(req,req.tenantAccess);
   if(data===null)return res.status(404).json({success:false,code:"NOT_FOUND"});
   return res.status(status).json({success:true,...(key?{[key]:data}:data)});
  }catch(e){
   const code=e.code;
   const http=code==="TENANT_ACCESS_DENIED"?403:code==="NOT_FOUND"?404:typeof code==="string"&&(/^INVALID_/.test(code))?400:typeof code==="string"&&code.endsWith("_CONFLICT")?409:500;
   if(http===500)console.error("Tenant operation failed",typeof code==="string"&&/^[0-9A-Z_]+$/.test(code)?code:"UNKNOWN");
   return res.status(http).json({success:false,code:http===500?"OPERATION_FAILED":code});
  }
 };
}
router.get("/vehicles",endpoint((r,a)=>vehicles.listTenantVehicles(pool,a,page(r,true))));
router.get("/vehicles/:vehicleId",endpoint((r,a)=>vehicles.getTenantVehicle(pool,a,r.params.vehicleId),{key:"vehicle"}));
router.post("/vehicles",endpoint((r,a)=>vehicles.createTenantVehicle(pool,a,r.body),{status:201,key:"vehicle"}));
router.get("/drivers",endpoint((r,a)=>employees.listTenantDrivers(pool,a,page(r))));
router.get("/employees",endpoint((r,a)=>employees.listTenantEmployees(pool,a,page(r))));
router.post("/vehicles/:vehicleId/assignment",endpoint((r,a)=>custody.assignTenantVehicle(pool,a,r.params.vehicleId,r.body?.membershipId),{status:201,key:"assignment"}));
router.post("/vehicles/:vehicleId/unassignment",endpoint((r,a)=>custody.unassignTenantVehicle(pool,a,r.params.vehicleId,r.body?.assignmentId,r.body?.reason),{key:"vehicle"}));
router.get("/trips",endpoint((r,a)=>trips.listTenantTrips(pool,a,page(r))));
router.get("/trips/:tripId",endpoint((r,a)=>trips.getTenantTrip(pool,a,r.params.tripId),{key:"trip"}));
router.post("/trips",endpoint((r,a)=>trips.createTenantTrip(pool,a,r.body),{status:201,key:"trip"}));
router.post("/trips/:tripId/submit",endpoint((r,a)=>trips.submitTenantTrip(pool,a,r.params.tripId),{key:"trip"}));
router.post("/trips/:tripId/decision",endpoint((r,a)=>trips.decideTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"}));
router.post("/trips/:tripId/dispatch",endpoint((r,a)=>trips.dispatchTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"}));
router.post("/trips/:tripId/departure",endpoint((r,a)=>trips.acknowledgeTenantTrip(pool,a,r.params.tripId),{key:"trip"}));
router.post("/trips/:tripId/return",endpoint((r,a)=>trips.reportTenantTripReturn(pool,a,r.params.tripId,r.body),{key:"trip"}));
router.post("/trips/:tripId/complete",endpoint((r,a)=>trips.completeTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"}));
router.get("/trips/:tripId/expenses",endpoint((r,a)=>expenses.listTripExpenses(pool,a,r.params.tripId,page(r))));
router.post("/trips/:tripId/expenses",endpoint((r,a)=>expenses.submitTripExpense(pool,a,r.params.tripId,r.body),{status:201,key:"expense"}));
router.post("/trips/:tripId/expenses/:expenseId/review",endpoint((r,a)=>expenses.reviewTripExpense(pool,a,r.params.tripId,r.params.expenseId,r.body),{key:"expense"}));
router.post("/trips/:tripId/expenses/:expenseId/decision",endpoint((r,a)=>expenses.decideTripExpense(pool,a,r.params.tripId,r.params.expenseId,r.body),{key:"expense"}));
router.post("/trips/:tripId/expenses/:expenseId/payment",endpoint((r,a)=>expenses.recordTripExpensePayment(pool,a,r.params.tripId,r.params.expenseId,r.body),{status:201,key:"payment"}));
router.post("/trips/:tripId/expenses/:expenseId/settlement",endpoint((r,a)=>expenses.settleTripAdvance(pool,a,r.params.tripId,r.params.expenseId,r.body),{status:201,key:"settlement"}));
router.get("/trips/:tripId/balance",endpoint((r,a)=>expenses.getTripExpenseBalance(pool,a,r.params.tripId),{key:"balance"}));
module.exports=router;

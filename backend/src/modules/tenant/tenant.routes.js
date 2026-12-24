"use strict";
const express=require("express");
const pool=require("../../config/database.js");
const {assertTenantRuntime}=require("../../config/tenant-runtime-guard.js");
const {authenticateTenant}=require("../../middleware/tenant-authentication.js");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {createOpaqueProtectedRequest}=require("../../middleware/opaque-protected-request.js");
const {forbidden,unavailable}=require("../auth/opaque-request-boundary.js");
const {resolveOrganizationContext}=require("../../middleware/organization-context.js");
const vehicles=require("../vehicles/tenant-vehicle.service.js");
const employees=require("../accounts/tenant-employee.service.js");
const custody=require("../assignments/tenant-assignment.service.js");
const trips=require("../trips/tenant-trip.service.js");
const expenses=require("../trips/trip-expense.service.js");
const maintenance=require("../maintenance/tenant-maintenance.service.js");
const budgets=require("../maintenance/maintenance-finance.service.js");
const execution=require("../maintenance/authorized-maintenance.service.js");
const reconciliation=require("../maintenance/maintenance-reconciliation.service.js");
const fuel=require("../fuel-planning/tenant-fuel.service.js");
const documents=require("../documents/tenant-document.service.js");
const messages=require("../communications/tenant-message.service.js");
const {lifecycleEnabled,lifecycleHttp}=require("../accounts/tenant-membership-lifecycle-http.cjs");
const {historyEnabled,historyHttp}=require("../accounts/tenant-employee-history-http.cjs");
const {candidateRestrictedHttp,configuredInvitation,configuredMembership}=require("../accounts/candidate-restricted-onboarding.cjs");
const router=express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
// Explicit, loopback-only disposable route composition; do not fall through
// to the existing Bearer/legacy stack when candidate configuration is invalid.
const candidateRouter=express.Router();
function candidatePreflight(allowedRoles){
 return (req,res,next)=>{
  const config=req.app.locals.c5OpaqueAuth;
  try{
   if(!config || req.socket.remoteAddress!=="127.0.0.1")return unavailable(res);
   return createOpaqueProtectedRequest({pool,mode:"tenant",expectedOrigin:config.expectedOrigin,csrfKey:config.csrfKey})(allowedRoles)(req,res,next);
  }catch{return unavailable(res);}
 };
}
router.use((req,res,next)=>{
 try{
  if(!candidateEnabled())return next();
  if(req.socket.remoteAddress!=="127.0.0.1" || req.secure!==true)return forbidden(res);
  return candidateRouter(req,res,next);
 }catch{return unavailable(res);}
});
router.use(authenticateTenant);
// Preflight separates expired/revoked session (401) from role denial (403).
// Every service independently rechecks live authority inside its transaction.
router.use(async(req,res,next)=>{
 try{
  await assertTenantRuntime(pool);
  const a=req.tenantAccess,ctx=await resolveOrganizationContext(pool,a.identity,a.organizationId);
  if(!ctx)return res.status(401).json({success:false,code:"INVALID_TENANT_SESSION"});
  await pool.query("UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=$1 AND user_id=$2 AND organization_id=$3 AND membership_id IS NOT NULL AND COALESCE(to_jsonb(user_sessions)->>'credential_kind','legacy_jwt') = 'legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes' AND last_activity_at<clock_timestamp()-interval '1 minute'",[a.identity.sid,a.identity.userId,a.organizationId]);
  next();
 }catch{res.status(500).json({success:false,code:"AUTHENTICATION_FAILED"});}
});
function page(req,vehicle=false){
 const after=req.query.after??"0",limit=req.query.limit??"50";
 if(typeof after!=="string"||!/^(0|[1-9]\d{0,18})$/.test(after)||typeof limit!=="string"||!/^[1-9]\d{0,2}$/.test(limit)||Number(limit)>100)throw Object.assign(Error("Invalid pagination"),{code:"INVALID_INPUT"});
 return {after:vehicle?Number(after):after,limit:Number(limit)};
}
function endpoint(work,{status=200,key=null,accessKey="tenantAccess"}={}){
 return async(req,res)=>{
  try{
   const data=await work(req,req[accessKey]);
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
// Mount only explicitly classified, converted service callbacks. Both route
// stacks reuse the same handler and fixed role list, with no candidate fallback.
function migrated(method,path,allowedRoles,work,options={}){
 candidateRouter[method](path,candidatePreflight(allowedRoles),endpoint(work,{...options,accessKey:"opaqueAccess"}));
 router[method](path,endpoint(work,options));
}
migrated("get","/vehicles",["Fleet Manager"],(r,a)=>vehicles.listTenantVehicles(pool,a,page(r,true)));
migrated("get","/vehicles/:vehicleId",["Fleet Manager"],(r,a)=>vehicles.getTenantVehicle(pool,a,r.params.vehicleId),{key:"vehicle"});
migrated("post","/vehicles",["Fleet Manager"],(r,a)=>vehicles.createTenantVehicle(pool,a,r.body),{status:201,key:"vehicle"});
migrated("get","/drivers",["Fleet Manager"],(r,a)=>employees.listTenantDrivers(pool,a,page(r)));
if(process.env.ONB05_INTEGRATION==="true"){
 const {acceptanceHttp}=require("../accounts/tenant-invitation-accept-http.cjs");
 router.get("/invitations/acceptance",acceptanceHttp("availability"));
 router.post("/invitations/acceptance",acceptanceHttp("accept"));
}
if(process.env.ONB04_INTEGRATION==="true"){
 const {invitationHttp}=require("../accounts/tenant-invitation-management-http.cjs");
 router.get("/invitations",invitationHttp("list"));
 router.post("/invitations",invitationHttp("issue"));
 router.post("/invitations/:invitationId/revoke",invitationHttp("revoke"));
 if(process.env.ONB08_RENEWAL_INTEGRATION==="true")router.post("/invitations/:invitationId/renew",invitationHttp("renew"));
}
migrated("get","/employees",["admin"],(r,a)=>employees.listTenantEmployees(pool,a,{...page(r),search:r.query.search,status:r.query.status,membershipRole:r.query.membershipRole}));
migrated("get","/employees/summary",["admin"],async(r,a)=>{
 const summary=await employees.getTenantEmployeeSummary(pool,a);if(summary===null)return null;
 return {summary,...(a.mode==="tenant"&&configuredInvitation(r.app.locals.c5Restricted)?{invitationIssueEnabled:true}:{})};
});
candidateRouter.post("/invitations",candidatePreflight(["admin"]),candidateRestrictedHttp(pool,"invitation"));
candidateRouter.post("/employees/:membershipId/decision",candidatePreflight(["admin"]),candidateRestrictedHttp(pool,"membership"));
migrated("get","/employees/:membershipId",["admin"],async(r,a)=>{
 const employee=await employees.getAdminTenantEmployee(pool,a,r.params.membershipId);
 if(employee===null)return null;
 // Only the independently restricted configured candidate decision capability is advertised.
 if(a.mode==="tenant")return {employee,...(configuredMembership(r.app.locals.c5Restricted)?{membershipDecisionEnabled:true}:{})};
 return {employee,...(r.app.locals.membershipExecutor?{membershipDecisionEnabled:true}:{}),...(lifecycleEnabled(r)?{membershipLifecycleEnabled:true}:{}),...(historyEnabled(r)?{employeeHistoryEnabled:true}:{})};
});
if(process.env.PRODUCT03D_INTEGRATION==="true"){
 router.post("/employees/:membershipId/decision",require("../accounts/tenant-membership-decision-http.cjs").membershipDecisionHttp);
}
if(process.env.ADM04B_INTEGRATION==="true"){
 router.get("/employees/:membershipId/lifecycle",lifecycleHttp("current"));
 router.get("/employees/:membershipId/lifecycle/operations/:operationId",lifecycleHttp("operation"));
 router.post("/employees/:membershipId/lifecycle",lifecycleHttp("transition"));
}
if(process.env.ADM05B_INTEGRATION==="true")router.get("/employees/:membershipId/history/:kind",historyHttp);
migrated("post","/vehicles/:vehicleId/assignment",["Fleet Manager"],(r,a)=>custody.assignTenantVehicle(pool,a,r.params.vehicleId,r.body?.membershipId),{status:201,key:"assignment"});
migrated("post","/vehicles/:vehicleId/unassignment",["Fleet Manager"],(r,a)=>custody.unassignTenantVehicle(pool,a,r.params.vehicleId,r.body?.assignmentId,r.body?.reason),{key:"vehicle"});
migrated("get","/trips",["Fleet Manager","Driver","Finance Manager"],(r,a)=>trips.listTenantTrips(pool,a,page(r)));
migrated("get","/trips/:tripId",["Fleet Manager","Driver","Finance Manager"],(r,a)=>trips.getTenantTrip(pool,a,r.params.tripId),{key:"trip"});
migrated("post","/trips",["Fleet Manager"],(r,a)=>trips.createTenantTrip(pool,a,r.body),{status:201,key:"trip"});
migrated("post","/trips/:tripId/submit",["Fleet Manager"],(r,a)=>trips.submitTenantTrip(pool,a,r.params.tripId),{key:"trip"});
migrated("post","/trips/:tripId/decision",["Finance Manager"],(r,a)=>trips.decideTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"});
migrated("post","/trips/:tripId/dispatch",["Fleet Manager"],(r,a)=>trips.dispatchTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"});
migrated("post","/trips/:tripId/departure",["Driver"],(r,a)=>trips.acknowledgeTenantTrip(pool,a,r.params.tripId),{key:"trip"});
migrated("post","/trips/:tripId/return",["Driver"],(r,a)=>trips.reportTenantTripReturn(pool,a,r.params.tripId,r.body),{key:"trip"});
migrated("post","/trips/:tripId/complete",["Fleet Manager"],(r,a)=>trips.completeTenantTrip(pool,a,r.params.tripId,r.body),{key:"trip"});
migrated("get","/trips/:tripId/expenses",["Driver","Fleet Manager","Finance Manager"],(r,a)=>expenses.listTripExpenses(pool,a,r.params.tripId,page(r)));
migrated("post","/trips/:tripId/expenses",["Driver"],(r,a)=>expenses.submitTripExpense(pool,a,r.params.tripId,r.body),{status:201,key:"expense"});
migrated("post","/trips/:tripId/expenses/:expenseId/review",["Fleet Manager"],(r,a)=>expenses.reviewTripExpense(pool,a,r.params.tripId,r.params.expenseId,r.body),{key:"expense"});
migrated("post","/trips/:tripId/expenses/:expenseId/decision",["Finance Manager"],(r,a)=>expenses.decideTripExpense(pool,a,r.params.tripId,r.params.expenseId,r.body),{key:"expense"});
migrated("post","/trips/:tripId/expenses/:expenseId/payment",["Finance Manager"],(r,a)=>expenses.recordTripExpensePayment(pool,a,r.params.tripId,r.params.expenseId,r.body),{status:201,key:"payment"});
migrated("post","/trips/:tripId/expenses/:expenseId/settlement",["Finance Manager"],(r,a)=>expenses.settleTripAdvance(pool,a,r.params.tripId,r.params.expenseId,r.body),{status:201,key:"settlement"});
migrated("get","/trips/:tripId/balance",["Driver","Fleet Manager","Finance Manager"],(r,a)=>expenses.getTripExpenseBalance(pool,a,r.params.tripId),{key:"balance"});
migrated("get","/vehicles/:vehicleId/maintenance",["Fleet Manager"],(r,a)=>maintenance.listTenantMaintenance(pool,a,r.params.vehicleId,page(r,true)));
migrated("post","/vehicles/:vehicleId/withdraw",["Fleet Manager"],(r,a)=>maintenance.withdrawUnsafeVehicle(pool,a,r.params.vehicleId,r.body?.reason),{key:"withdrawal"});
migrated("get","/maintenance/budgets",["Fleet Manager","Finance Manager"],(r,a)=>budgets.listMaintenanceBudgets(pool,a,page(r)));
migrated("post","/maintenance/budgets",["Fleet Manager"],(r,a)=>budgets.submitMaintenanceBudget(pool,a,r.body),{status:201,key:"request"});
migrated("post","/maintenance/budgets/:requestId/decision",["Finance Manager"],(r,a)=>budgets.decideMaintenanceBudget(pool,a,r.params.requestId,r.body),{key:"request"});
migrated("post","/vehicles/:vehicleId/maintenance/start",["Fleet Manager"],(r,a)=>execution.startAuthorizedMaintenance(pool,a,r.params.vehicleId,r.body?.requestId,r.body),{status:201});
migrated("post","/vehicles/:vehicleId/maintenance/:maintenanceId/complete",["Fleet Manager"],(r,a)=>execution.completeAuthorizedMaintenance(pool,a,r.params.vehicleId,r.params.maintenanceId,r.body));
migrated("post","/vehicles/:vehicleId/maintenance/:maintenanceId/ready",["Fleet Manager"],(r,a)=>execution.confirmAuthorizedMaintenanceReady(pool,a,r.params.vehicleId,r.params.maintenanceId,r.body));
migrated("get","/maintenance/reconciliations",["Finance Manager","Fleet Manager"],(r,a)=>reconciliation.listMaintenanceReconciliations(pool,a,page(r)));
migrated("post","/vehicles/:vehicleId/maintenance/:maintenanceId/reconcile",["Finance Manager"],(r,a)=>reconciliation.reconcileMaintenance(pool,a,r.params.vehicleId,r.params.maintenanceId,r.body),{status:201,key:"reconciliation"});
migrated("get","/fuel-budgets",["Fleet Manager","Finance Manager"],(r,a)=>fuel.listTenantFuelBudgets(pool,a,page(r,true)));
migrated("get","/fuel-budgets/:proposalId",["Fleet Manager","Finance Manager"],(r,a)=>fuel.getTenantFuelBudget(pool,a,r.params.proposalId),{key:"proposal"});
migrated("post","/fuel-budgets",["Fleet Manager"],(r,a)=>fuel.createTenantFuelDraft(pool,a,r.body),{status:201,key:"proposal"});
migrated("post","/fuel-budgets/:proposalId/submit",["Fleet Manager"],(r,a)=>fuel.submitTenantFuelBudget(pool,a,r.params.proposalId),{key:"proposal"});
migrated("post","/fuel-budgets/:proposalId/decision",["Finance Manager"],(r,a)=>fuel.decideTenantFuelBudget(pool,a,r.params.proposalId,r.body),{key:"proposal"});
// Owner type and identifier are explicit; never infer driver ownership from a vehicle.
router.get("/documents/:kind/:ownerId",endpoint((r,a)=>documents.listTenantDocuments(pool,a,r.params.kind,r.params.ownerId,page(r))));
migrated("post","/documents/:kind/:ownerId",["Fleet Manager","Driver"],(r,a)=>documents.registerTenantDocument(pool,a,r.params.kind,r.params.ownerId,r.body),{status:201,key:"document"});
migrated("post","/documents/:kind/:ownerId/:documentId/review",["Fleet Manager"],(r,a)=>documents.reviewTenantDocument(pool,a,r.params.kind,r.params.ownerId,r.params.documentId,r.body),{key:"document"});
const documentBody=()=>express.raw({type:["application/pdf","image/jpeg","image/png"],limit:"10mb",inflate:false});
const uploadDocument=(r,a)=>documents.quarantineDocumentFile(pool,a,r.params.kind,r.params.ownerId,r.params.documentId,{bytes:r.body,content_type:r.get("content-type")});
candidateRouter.put("/documents/:kind/:ownerId/:documentId/file",candidatePreflight(["Fleet Manager","Driver"]),documentBody(),endpoint(uploadDocument,{status:201,key:"file",accessKey:"opaqueAccess"}));
router.put("/documents/:kind/:ownerId/:documentId/file",documentBody(),endpoint(uploadDocument,{status:201,key:"file"}));
function sendDocument(accessKey){return async(req,res)=>{
 try{
  const file=await documents.getTenantDocumentFile(pool,req[accessKey],req.params.kind,req.params.ownerId,req.params.documentId);
  res.set("Content-Type",file.content_type);
  res.set("Content-Disposition",'attachment; filename="document.'+({"application/pdf":"pdf","image/jpeg":"jpg","image/png":"png"}[file.content_type])+'"');
  res.set("X-Content-Type-Options","nosniff");
  res.set("Cache-Control","no-store");
  return res.send(file.bytes);
 }catch(e){
  const status=e.code==="TENANT_ACCESS_DENIED"?403:e.code==="NOT_FOUND"?404:e.code==="INVALID_INPUT"?400:e.code==="DOCUMENT_CONFLICT"?409:500;
  return res.status(status).json({success:false,code:status===500?"OPERATION_FAILED":e.code});
 }
};}
// Download authorization writes an audit record. In the candidate it must
// therefore be POST, with CSRF/version and the restricted write transaction.
// Never allow the original GET to fall back into legacy auth in candidate mode.
candidateRouter.post("/documents/:kind/:ownerId/:documentId/file/download",candidatePreflight(["Fleet Manager","Driver"]),sendDocument("opaqueAccess"));
router.get("/documents/:kind/:ownerId/:documentId/file",sendDocument("tenantAccess"));
function documentError(error,req,res,next){
 if(error.type==="entity.too.large")return res.status(413).json({success:false,code:"FILE_TOO_LARGE"});
 if(error.status===415)return res.status(415).json({success:false,code:"UNSUPPORTED_CONTENT"});
 return next(error);
}
candidateRouter.use(documentError);
router.use(documentError);
migrated("get","/message-contacts",["Fleet Manager","Driver","Finance Manager"],(r,a)=>messages.listMessageRecipients(pool,a,page(r)));
migrated("get","/messages",["Fleet Manager","Driver","Finance Manager"],(r,a)=>messages.listMessages(pool,a,{...page(r),box:r.query.box}));
migrated("post","/messages",["Fleet Manager","Driver","Finance Manager"],(r,a)=>messages.sendMessage(pool,a,r.body),{status:201,key:"message"});
migrated("post","/messages/:messageId/read",["Fleet Manager","Driver","Finance Manager"],(r,a)=>messages.acknowledgeMessage(pool,a,r.params.messageId),{key:"message"});
candidateRouter.use((req,res)=>forbidden(res));
module.exports=router;

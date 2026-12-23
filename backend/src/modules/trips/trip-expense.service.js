"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const categories=["Accommodation","Breakfast","Lunch","Dinner","Fuel","Parking and tolls","Emergency expenses","Other"];
class TripExpenseError extends Error{constructor(code){super(code==="NOT_FOUND"?"Expense resource not found":"Expense operation unavailable");this.code=code;}}
function invalid(){throw new TripExpenseError("INVALID_INPUT");}
function conflict(){throw new TripExpenseError("EXPENSE_CONFLICT");}
function note(v,max=2000){if(typeof v!=="string"||!v.trim()||Array.from(v.trim()).length>max||v.includes("\x00"))invalid();return v.trim();}
function money(v){if(typeof v!=="string"||!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(v))invalid();const [a,b=""]=v.split(".");const n=BigInt(a)*100n+BigInt(b.padEnd(2,"0"));if(n<=0n)invalid();return n;}
function validateExpense(input){
 if(!["advance","reimbursement"].includes(input?.funding_mode)||!categories.includes(input?.category)||typeof input?.client_request_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.client_request_id))invalid();
 const date=input.expense_date;
 if(typeof date!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)invalid();
 money(input.requested_amount);
 const evidence=input.evidence_reference==null?null:note(input.evidence_reference,200);
 if(input.funding_mode==="reimbursement"&&!evidence)invalid();
 return {...input,justification:note(input.justification),evidence_reference:evidence};
}
function tx(pool,access,roles,work){return withBusinessTenantTransaction(pool,access,{allowedRoles:roles,effect:"write",businessError:TripExpenseError},work);}
function legacyTx(pool,access,roles,work){return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);}
const fields="expense_id::text AS expense_id,trip_id::text AS trip_id,driver_membership_id::text AS driver_membership_id,funding_mode,category,expense_date::text AS expense_date,requested_amount,justification,evidence_reference,status,submitted_at,fleet_reviewed_by::text AS fleet_reviewed_by,fleet_reviewed_at,fleet_note,finance_reviewed_by::text AS finance_reviewed_by,finance_reviewed_at,finance_note,approved_amount";
async function lockTrip(client,org,id){
 const {rows:[t]}=await client.query("SELECT driver_membership_id::text AS driver,status,departure_date::text AS departure_date,return_date::text AS return_date,to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS today FROM public.trips WHERE organization_id=$1 AND trip_id=$2 FOR UPDATE",[org,id]);
 if(!t)throw new TripExpenseError("NOT_FOUND");return t;
}
async function submitTripExpense(pool,access,tripId,input){
 if(!validOrganizationId(tripId))invalid();const x=validateExpense(input);
 try{return await tx(pool,access,["Driver"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockTrip(client,org,tripId);
  if(t.driver!==ctx.membershipId)throw new TripExpenseError("NOT_FOUND");
  if(x.expense_date<t.departure_date||x.expense_date>t.return_date)conflict();
  if(x.funding_mode==="advance"&&(!["authorized","dispatched","in progress"].includes(t.status)||x.expense_date<t.today))conflict();
  if(x.funding_mode==="reimbursement"&&(!["in progress","return reported","completed","interrupted"].includes(t.status)||x.expense_date>t.today))conflict();
  const {rows:[r]}=await client.query("INSERT INTO public.trip_expense_requests(organization_id,trip_id,driver_membership_id,funding_mode,category,expense_date,requested_amount,justification,evidence_reference,client_request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING "+fields,[org,tripId,ctx.membershipId,x.funding_mode,x.category,x.expense_date,x.requested_amount,x.justification,x.evidence_reference,x.client_request_id]);
  return r;
 });}catch(e){if(e.code==="23505")conflict();throw e;}
}
async function reviewTripExpense(pool,access,tripId,expenseId,input){
 if(!validOrganizationId(tripId)||!validOrganizationId(expenseId)||!["endorse","reject"].includes(input?.decision))invalid();
 const reason=note(input.review_note);
 return tx(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockTrip(client,org,tripId);
  if(t.driver===ctx.membershipId)conflict();
  const result=await client.query("UPDATE public.trip_expense_requests SET status=$4,fleet_reviewed_by=$5,fleet_reviewed_at=clock_timestamp(),fleet_note=$6 WHERE organization_id=$1 AND trip_id=$2 AND expense_id=$3 AND status='submitted' RETURNING "+fields,[org,tripId,expenseId,input.decision==="endorse"?"fleet endorsed":"fleet rejected",ctx.membershipId,reason]);
  if(result.rowCount!==1)conflict();return result.rows[0];
 });
}
async function decideTripExpense(pool,access,tripId,expenseId,input){
 if(!validOrganizationId(tripId)||!validOrganizationId(expenseId)||!["approve","reject"].includes(input?.decision))invalid();
 const reason=note(input.decision_note),approved=input.decision==="approve"?money(input.approved_amount):null;
 if(approved===null&&input.approved_amount!=null)invalid();
 return tx(pool,access,["Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockTrip(client,org,tripId);
  const {rows:[e]}=await client.query("SELECT status,funding_mode,expense_date::text AS expense_date,requested_amount,fleet_reviewed_by::text AS reviewer FROM public.trip_expense_requests WHERE organization_id=$1 AND trip_id=$2 AND expense_id=$3 FOR UPDATE",[org,tripId,expenseId]);
  if(!e)throw new TripExpenseError("NOT_FOUND");
  if(e.status!=="fleet endorsed"||t.driver===ctx.membershipId||e.reviewer===ctx.membershipId)conflict();
  if(approved!==null){
   if(approved>money(e.requested_amount))invalid();
   if(e.funding_mode==="advance"&&(!["authorized","dispatched","in progress"].includes(t.status)||e.expense_date<t.today))conflict();
   const available=await client.query("SELECT a.approved_amount-COALESCE((SELECT SUM(e.approved_amount) FROM public.trip_expense_requests e WHERE e.organization_id=a.organization_id AND e.trip_id=a.trip_id AND e.status='approved'),0)>=$3::numeric AS sufficient FROM public.trip_authorizations a WHERE a.organization_id=$1 AND a.trip_id=$2 AND a.decision='approved' FOR SHARE",[org,tripId,input.approved_amount]);
   if(available.rows[0]?.sufficient!==true)conflict();
  }
  const result=await client.query("UPDATE public.trip_expense_requests SET status=$4,finance_reviewed_by=$5,finance_reviewed_at=clock_timestamp(),finance_note=$6,approved_amount=$7 WHERE organization_id=$1 AND trip_id=$2 AND expense_id=$3 AND status='fleet endorsed' RETURNING "+fields,[org,tripId,expenseId,input.decision==="approve"?"approved":"rejected",ctx.membershipId,reason,input.approved_amount??null]);
  if(result.rowCount!==1)conflict();return result.rows[0];
 });
}
async function listTripExpenses(pool,access,tripId,{after="0",limit=50}={}){
 if(!validOrganizationId(tripId)||(after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Driver","Fleet Manager","Finance Manager"],effect:"read",businessError:TripExpenseError},async(client,ctx)=>{
  const {rows:[t]}=await client.query("SELECT driver_membership_id::text AS driver FROM public.trips WHERE organization_id=$1 AND trip_id=$2",[ctx.organizationId,tripId]);
  if(!t||(ctx.role==="Driver"&&t.driver!==ctx.membershipId))throw new TripExpenseError("NOT_FOUND");
  const {rows}=await client.query("SELECT "+fields+",EXISTS(SELECT 1 FROM public.trip_expense_payments p WHERE p.organization_id=trip_expense_requests.organization_id AND p.expense_id=trip_expense_requests.expense_id) AS payment_recorded,EXISTS(SELECT 1 FROM public.trip_advance_settlements s WHERE s.organization_id=trip_expense_requests.organization_id AND s.expense_id=trip_expense_requests.expense_id) AS advance_settled FROM public.trip_expense_requests WHERE organization_id=$1 AND trip_id=$2 AND expense_id>$3 AND ($4::text<>'Finance Manager' OR status IN ('fleet endorsed','approved','rejected')) ORDER BY expense_id LIMIT $5",[ctx.organizationId,tripId,after,ctx.role,limit+1]);
  const expenses=rows.slice(0,limit);return {expenses,nextCursor:rows.length>limit?expenses.at(-1).expense_id:null};
 });
}
function nonnegative(v){
 if(typeof v!=="string"||!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(v))invalid();
 const [a,b=""]=v.split(".");return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));
}
async function lockApprovedExpense(client,org,tripId,expenseId,ctx){
 const t=await lockTrip(client,org,tripId);
 const {rows:[e]}=await client.query("SELECT funding_mode,status,approved_amount,expense_date::text AS expense_date,evidence_reference,driver_membership_id::text AS driver,fleet_reviewed_by::text AS reviewer FROM public.trip_expense_requests WHERE organization_id=$1 AND trip_id=$2 AND expense_id=$3 FOR UPDATE",[org,tripId,expenseId]);
 if(!e)throw new TripExpenseError("NOT_FOUND");
 if(e.status!=="approved"||!e.approved_amount||e.driver===ctx.membershipId||e.reviewer===ctx.membershipId)conflict();
 return {t,e};
}
async function claimEvidence(client,org,tripId,expenseId,reference){
 await client.query("INSERT INTO public.trip_expense_evidence_claims(organization_id,trip_id,expense_id,normalized_reference) VALUES ($1,$2,$3,lower(btrim($4)))",[org,tripId,expenseId,reference]);
}
// Finance records an externally completed transfer. No banking API or money movement.
async function recordTripExpensePayment(pool,access,tripId,expenseId,input){
 if(!validOrganizationId(tripId)||!validOrganizationId(expenseId)||input?.payment_confirmed!==true)invalid();
 const reference=note(input.payment_reference,200),amount=money(input.amount);
 try{return await tx(pool,access,["Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,{t,e}=await lockApprovedExpense(client,org,tripId,expenseId,ctx);
  if(amount!==money(e.approved_amount))conflict();
  if(e.funding_mode==="advance"&&(!["authorized","dispatched","in progress"].includes(t.status)||e.expense_date<t.today))conflict();
  if(e.funding_mode==="reimbursement"){
   // Do not pay reimbursements while company advances remain unaccounted for.
   const pending=await client.query("SELECT 1 FROM public.trip_expense_requests e JOIN public.trip_expense_payments p ON p.organization_id=e.organization_id AND p.expense_id=e.expense_id LEFT JOIN public.trip_advance_settlements s ON s.organization_id=p.organization_id AND s.expense_id=p.expense_id WHERE e.organization_id=$1 AND e.trip_id=$2 AND e.funding_mode='advance' AND s.expense_id IS NULL LIMIT 1",[org,tripId]);
   if(pending.rowCount||!e.evidence_reference)conflict();
   await claimEvidence(client,org,tripId,expenseId,e.evidence_reference);
  }
  if(e.funding_mode==="advance"){
   // Prevent a new advance after reimbursement has been paid on the same trip.
   const reimbursements=await client.query("SELECT 1 FROM public.trip_expense_requests e JOIN public.trip_expense_payments p ON p.organization_id=e.organization_id AND p.expense_id=e.expense_id WHERE e.organization_id=$1 AND e.trip_id=$2 AND e.funding_mode='reimbursement' LIMIT 1",[org,tripId]);
   if(reimbursements.rowCount)conflict();
  }
  const {rows:[r]}=await client.query("INSERT INTO public.trip_expense_payments(expense_id,organization_id,trip_id,amount,payment_reference,recorded_by_membership_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING expense_id::text AS expense_id,amount,payment_reference,recorded_at",[expenseId,org,tripId,e.approved_amount,reference,ctx.membershipId]);
  return r;
 });}catch(e){if(e.code==="23505")conflict();throw e;}
}
async function settleTripAdvance(pool,access,tripId,expenseId,input){
 if(!validOrganizationId(tripId)||!validOrganizationId(expenseId))invalid();
 const accounted=nonnegative(input?.accounted_amount),returned=nonnegative(input?.returned_amount),reason=note(input?.settlement_note);
 const evidence=accounted>0n?note(input.evidence_reference,200):null;
 const returnRef=returned>0n?note(input.return_reference,200):null;
 if((accounted===0n&&input.evidence_reference!=null)||(returned===0n&&input.return_reference!=null)||input.return_confirmed!==true&&returned>0n)invalid();
 const candidate=candidateEnabled();
 try{return await tx(pool,access,["Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,{e}=await lockApprovedExpense(client,org,tripId,expenseId,ctx);
  if(e.funding_mode!=="advance")conflict();
  // In the restricted candidate, recordTripExpensePayment and settlement
  // serialize on the same trip/expense locks. The existing operational
  // role has INSERT/SELECT only on the payment relation. Refuse grant drift
  // rather than adding UPDATE merely to acquire a redundant row lock.
  if(candidate){
   const {rows:[capability]}=await client.query("SELECT has_any_column_privilege(current_user,'public.trip_expense_payments','UPDATE') OR has_table_privilege(current_user,'public.trip_expense_payments','DELETE,TRUNCATE') AS mutable");
   if(capability?.mutable!==false)throw Error("Unsafe payment mutation capability");
  }
  const {rows:[p]}=await client.query("SELECT amount FROM public.trip_expense_payments WHERE organization_id=$1 AND trip_id=$2 AND expense_id=$3"+(candidate?"":" FOR SHARE"),[org,tripId,expenseId]);
  if(!p||accounted+returned!==money(p.amount)||money(p.amount)!==money(e.approved_amount))conflict();
  if(evidence)await claimEvidence(client,org,tripId,expenseId,evidence);
  const {rows:[r]}=await client.query("INSERT INTO public.trip_advance_settlements(expense_id,organization_id,trip_id,advance_amount,accounted_amount,returned_amount,evidence_reference,return_reference,settlement_note,recorded_by_membership_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING expense_id::text AS expense_id,advance_amount,accounted_amount,returned_amount,recorded_at",[expenseId,org,tripId,p.amount,input.accounted_amount,input.returned_amount,evidence,returnRef,reason,ctx.membershipId]);
  return r;
 });}catch(e){if(e.code==="23505")conflict();throw e;}
}
async function getTripExpenseBalance(pool,access,tripId){
 if(!validOrganizationId(tripId))invalid();
 // A single statement snapshot couples visibility and the balance projection
 // without asking the SELECT-only candidate role to acquire write-grade locks.
 if(candidateEnabled())return withBusinessTenantTransaction(pool,access,{allowedRoles:["Driver","Fleet Manager","Finance Manager"],effect:"read",businessError:TripExpenseError},async(client,ctx)=>{
  const {rows:[r]}=await client.query("SELECT b.* FROM public.trips t CROSS JOIN LATERAL (SELECT COALESCE(SUM(e.approved_amount) FILTER(WHERE e.status='approved'),0)::numeric(14,2) AS approved,COALESCE(SUM(p.amount),0)::numeric(14,2) AS paid,COALESCE(SUM(s.returned_amount),0)::numeric(14,2) AS returned,COALESCE(SUM(CASE WHEN e.funding_mode='reimbursement' THEN p.amount ELSE s.accounted_amount END),0)::numeric(14,2) AS accounted,COALESCE(SUM(p.amount) FILTER(WHERE e.funding_mode='advance' AND s.expense_id IS NULL),0)::numeric(14,2) AS outstanding_advance,COALESCE(SUM(e.approved_amount) FILTER(WHERE e.status='approved' AND p.expense_id IS NULL),0)::numeric(14,2) AS approved_unpaid FROM public.trip_expense_requests e LEFT JOIN public.trip_expense_payments p ON p.organization_id=e.organization_id AND p.expense_id=e.expense_id LEFT JOIN public.trip_advance_settlements s ON s.organization_id=p.organization_id AND s.expense_id=p.expense_id WHERE e.organization_id=t.organization_id AND e.trip_id=t.trip_id) b WHERE t.organization_id=$1 AND t.trip_id=$2 AND ($3::text<>'Driver' OR t.driver_membership_id=$4)",[ctx.organizationId,tripId,ctx.role,ctx.membershipId]);
  if(!r)throw new TripExpenseError("NOT_FOUND");return r;
 });
 return legacyTx(pool,access,["Driver","Fleet Manager","Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,t=await lockTrip(client,org,tripId);
  if(ctx.role==="Driver"&&t.driver!==ctx.membershipId)throw new TripExpenseError("NOT_FOUND");
  const {rows:[r]}=await client.query("SELECT COALESCE(SUM(e.approved_amount) FILTER(WHERE e.status='approved'),0)::numeric(14,2) AS approved,COALESCE(SUM(p.amount),0)::numeric(14,2) AS paid,COALESCE(SUM(s.returned_amount),0)::numeric(14,2) AS returned,COALESCE(SUM(CASE WHEN e.funding_mode='reimbursement' THEN p.amount ELSE s.accounted_amount END),0)::numeric(14,2) AS accounted,COALESCE(SUM(p.amount) FILTER(WHERE e.funding_mode='advance' AND s.expense_id IS NULL),0)::numeric(14,2) AS outstanding_advance,COALESCE(SUM(e.approved_amount) FILTER(WHERE e.status='approved' AND p.expense_id IS NULL),0)::numeric(14,2) AS approved_unpaid FROM public.trip_expense_requests e LEFT JOIN public.trip_expense_payments p ON p.organization_id=e.organization_id AND p.expense_id=e.expense_id LEFT JOIN public.trip_advance_settlements s ON s.organization_id=p.organization_id AND s.expense_id=p.expense_id WHERE e.organization_id=$1 AND e.trip_id=$2",[org,tripId]);
  return r;
 });
}
module.exports={validateExpense,submitTripExpense,reviewTripExpense,decideTripExpense,listTripExpenses,recordTripExpensePayment,settleTripAdvance,getTripExpenseBalance,TripExpenseError};

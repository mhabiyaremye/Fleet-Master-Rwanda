"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
class FinancialRequestError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Financial resource not found":code==="INVALID_INPUT"?"Invalid financial request":"Financial request cannot be processed");this.code=code;}
}
function invalid(){throw new FinancialRequestError("INVALID_INPUT");}
function amount(value){
 // Require decimal strings to avoid binary floating-point and implicit rounding.
 if(typeof value!=="string"||!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value))invalid();
 const [whole,fraction=""]=value.split(".");
 const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,"0"));
 if(cents===0n)invalid();
 return {decimal:whole+"."+fraction.padEnd(2,"0"),cents};
}
function note(value){
 if(typeof value!=="string"||!value.trim()||Array.from(value.trim()).length>2000||value.includes("\x00"))invalid();
 return value.trim();
}
function vehicleId(value){
 if((typeof value!=="string"&&typeof value!=="number")||!/^[1-9]\d*$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>2147483647)invalid();
 return Number(value);
}
function transaction(pool,access,roles,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);
}
const projection="request_id::text AS request_id,vehicle_id,requested_by_membership_id::text AS requested_by_membership_id,requested_amount,justification,status,submitted_at,decided_by_membership_id::text AS decided_by_membership_id,decided_at,approved_amount,decision_note";
async function submitMaintenanceBudget(pool,access,input){
 const id=vehicleId(input?.vehicle_id),requested=amount(input?.requested_amount),reason=note(input?.justification);
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const vehicle=await client.query("SELECT vehicle_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR SHARE",[ctx.organizationId,id]);
  if(vehicle.rowCount!==1)throw new FinancialRequestError("NOT_FOUND");
  const result=await client.query("INSERT INTO public.maintenance_financial_requests(organization_id,vehicle_id,requested_by_membership_id,requested_amount,justification) VALUES ($1,$2,$3,$4,$5) RETURNING "+projection,[ctx.organizationId,id,ctx.membershipId,requested.decimal,reason]);
  return result.rows[0];
 });
}
async function decideMaintenanceBudget(pool,access,requestId,input){
 if(!validOrganizationId(requestId)||!["approved","rejected"].includes(input?.decision))invalid();
 const reason=note(input.decision_note);
 const approved=input.decision==="approved"?amount(input.approved_amount):null;
 if(input.decision==="rejected"&&input.approved_amount!==undefined&&input.approved_amount!==null)invalid();
 return transaction(pool,access,["Finance Manager"],async(client,ctx)=>{
  const {rows}=await client.query("SELECT requested_by_membership_id::text AS requester,requested_amount,status FROM public.maintenance_financial_requests WHERE organization_id=$1 AND request_id=$2 FOR UPDATE",[ctx.organizationId,requestId]);
  if(rows.length!==1)throw new FinancialRequestError("NOT_FOUND");
  const r=rows[0];
  if(r.status!=="submitted"||r.requester===ctx.membershipId)throw new FinancialRequestError("FINANCIAL_CONFLICT");
  if(approved&&approved.cents>amount(r.requested_amount).cents)invalid();
  const result=await client.query("UPDATE public.maintenance_financial_requests SET status=$3,decided_by_membership_id=$4,decided_at=clock_timestamp(),approved_amount=$5,decision_note=$6 WHERE organization_id=$1 AND request_id=$2 AND status='submitted' RETURNING "+projection,[ctx.organizationId,requestId,input.decision,ctx.membershipId,approved?.decimal??null,reason]);
  if(result.rowCount!==1)throw new FinancialRequestError("FINANCIAL_CONFLICT");
  return result.rows[0];
 });
}
async function listMaintenanceBudgets(pool,access,{after="0",limit=50}={}){
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager","Finance Manager"],effect:"read",businessError:FinancialRequestError},async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+projection+",(SELECT m.maintenance_id FROM public.maintenance_records m WHERE m.organization_id=maintenance_financial_requests.organization_id AND m.financial_request_id=maintenance_financial_requests.request_id) AS maintenance_id,(SELECT m.status FROM public.maintenance_records m WHERE m.organization_id=maintenance_financial_requests.organization_id AND m.financial_request_id=maintenance_financial_requests.request_id) AS maintenance_status,(SELECT m.cost FROM public.maintenance_records m WHERE m.organization_id=maintenance_financial_requests.organization_id AND m.financial_request_id=maintenance_financial_requests.request_id) AS declared_cost,(SELECT m.invoice_reference FROM public.maintenance_records m WHERE m.organization_id=maintenance_financial_requests.organization_id AND m.financial_request_id=maintenance_financial_requests.request_id) AS invoice_reference,EXISTS(SELECT 1 FROM public.maintenance_reconciliations r WHERE r.organization_id=maintenance_financial_requests.organization_id AND r.financial_request_id=maintenance_financial_requests.request_id) AS reconciled FROM public.maintenance_financial_requests WHERE organization_id=$1 AND request_id>$2 ORDER BY request_id LIMIT $3",[ctx.organizationId,after,limit+1]);
  const requests=rows.slice(0,limit);
  return {requests,nextCursor:rows.length>limit?requests.at(-1).request_id:null};
 });
}
module.exports={submitMaintenanceBudget,decideMaintenanceBudget,listMaintenanceBudgets,FinancialRequestError};

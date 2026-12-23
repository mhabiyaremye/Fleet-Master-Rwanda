"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
class ReconciliationError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Maintenance resource not found":code==="INVALID_INPUT"?"Invalid reconciliation input":"Maintenance reconciliation unavailable");this.code=code;}
}
function invalid(){throw new ReconciliationError("INVALID_INPUT");}
function conflict(){throw new ReconciliationError("RECONCILIATION_CONFLICT");}
function id(value){
 if((typeof value!=="number"&&typeof value!=="string")||!/^[1-9]\d*$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>2147483647)invalid();
 return Number(value);
}
function transaction(pool,access,roles,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);
}
const projection="reconciliation_id::text AS reconciliation_id,vehicle_id,maintenance_id,financial_request_id::text AS financial_request_id,reviewed_by_membership_id::text AS reviewed_by_membership_id,approved_amount,declared_cost,remaining_amount,decision,review_note,invoice_reference,reviewed_at";
async function reconcileMaintenance(pool,access,vehicleId,maintenanceId,input){
 const vehicle=id(vehicleId),record=id(maintenanceId);
 const decision=input?.decision,note=input?.review_note;
 if(!["accepted","disputed"].includes(decision)||typeof note!=="string"||!note.trim()||Array.from(note.trim()).length>2000||note.includes("\x00"))invalid();
 try{
  return await transaction(pool,access,["Finance Manager"],async(client,ctx)=>{
   const org=ctx.organizationId;
   // Match operational lock order. Do not require or change vehicle readiness.
   const v=await client.query("SELECT vehicle_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR UPDATE",[org,vehicle]);
   if(v.rowCount!==1)throw new ReconciliationError("NOT_FOUND");
   const {rows:[m]}=await client.query("SELECT status,cost,financial_request_id,started_by_membership_id,completed_by_membership_id,completed_at,invoice_reference FROM public.maintenance_records WHERE organization_id=$1 AND vehicle_id=$2 AND maintenance_id=$3 FOR UPDATE",[org,vehicle,record]);
   if(!m)throw new ReconciliationError("NOT_FOUND");
   if(m.status!=="completed"||!m.completed_at||!m.completed_by_membership_id||!m.started_by_membership_id||!m.financial_request_id)conflict();
   const {rows:[r]}=await client.query("SELECT status,approved_amount,requested_by_membership_id FROM public.maintenance_financial_requests WHERE organization_id=$1 AND vehicle_id=$2 AND request_id=$3 FOR SHARE",[org,vehicle,m.financial_request_id]);
   if(!r||r.status!=="approved"||r.approved_amount===null||[m.started_by_membership_id,m.completed_by_membership_id,r.requested_by_membership_id].includes(ctx.membershipId))conflict();
   const existing=await client.query("SELECT 1 FROM public.maintenance_reconciliations WHERE organization_id=$1 AND maintenance_id=$2",[org,record]);
   if(existing.rowCount)conflict();
   // Snapshot authoritative amounts; compare in PostgreSQL NUMERIC, never JS float.
   const result=await client.query("INSERT INTO public.maintenance_reconciliations(organization_id,vehicle_id,maintenance_id,financial_request_id,reviewed_by_membership_id,approved_amount,declared_cost,decision,review_note,invoice_reference) SELECT $1,$2,$3,$4,$5,$6::numeric,$7::numeric,$8,$9,$10 WHERE $7::numeric BETWEEN 0 AND $6::numeric RETURNING "+projection,[org,vehicle,record,m.financial_request_id,ctx.membershipId,r.approved_amount,m.cost,decision,note.trim(),m.invoice_reference]);
   if(result.rowCount!==1)conflict();
   return result.rows[0];
  });
 }catch(error){if(error.code==="23505")conflict();throw error;}
}
async function listMaintenanceReconciliations(pool,access,{after="0",limit=50}={}){
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Finance Manager","Fleet Manager"],effect:"read",businessError:ReconciliationError},async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+projection+" FROM public.maintenance_reconciliations WHERE organization_id=$1 AND reconciliation_id>$2 ORDER BY reconciliation_id LIMIT $3",[ctx.organizationId,after,limit+1]);
  const reconciliations=rows.slice(0,limit);
  return {reconciliations,nextCursor:rows.length>limit?reconciliations.at(-1).reconciliation_id:null};
 });
}
module.exports={reconcileMaintenance,listMaintenanceReconciliations,ReconciliationError};

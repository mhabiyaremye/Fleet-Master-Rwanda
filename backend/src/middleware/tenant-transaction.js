"use strict";
const {resolveOrganizationContext,validOrganizationId}=require("./organization-context.js");
const knownRoles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
class TenantAccessDenied extends Error {
 constructor(){super("Organization access denied");this.name="TenantAccessDenied";this.code="TENANT_ACCESS_DENIED";}
}
// Internal trusted database work only. Identity must come from verified JWT,
// never HTTP body. The callback must use this client and explicit tenant predicates.
// No RLS policies or tenant routes are activated by this helper.
async function withTenantTransaction(pool,{identity,organizationId,allowedRoles}={},work){
 if(!validOrganizationId(organizationId)||!Array.isArray(allowedRoles)||!allowedRoles.length||
    !allowedRoles.every(role=>knownRoles.has(role))||typeof work!=="function")throw new TenantAccessDenied();
 const permitted=new Set(allowedRoles);
 const client=await pool.connect();
 let destroy=false,begun=false;
 try{
  await client.query("BEGIN");begun=true;
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
  // Refuse contaminated connections; never inherit stale session-wide context.
  const previous=(await client.query("SELECT current_setting('fmr.organization_id',true) AS organization_id,current_setting('fmr.membership_id',true) AS membership_id")).rows[0];
  if(previous.organization_id||previous.membership_id){destroy=true;throw Error("Unexpected database tenant context");}
  const context=await resolveOrganizationContext(client,identity,organizationId,{lock:true});
  if(!context||!permitted.has(context.role))throw new TenantAccessDenied();
  await client.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[context.organizationId,context.membershipId]);
  const result=await work(client,context);
  // Recheck time-based/session authority before commit. Authority rows remain locked.
  const current=await resolveOrganizationContext(client,identity,organizationId);
  if(!current||current.membershipId!==context.membershipId||current.role!==context.role)throw new TenantAccessDenied();
  await client.query("COMMIT");begun=false;
  return result;
 }catch(error){
  if(begun){try{await client.query("ROLLBACK");}catch{destroy=true;}}
  else destroy=true;
  throw error;
 }finally{client.release(destroy);}
}
module.exports={withTenantTransaction,TenantAccessDenied};

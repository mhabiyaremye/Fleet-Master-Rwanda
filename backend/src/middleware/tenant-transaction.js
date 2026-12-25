"use strict";
const {resolveOrganizationContext,validOrganizationId}=require("./organization-context.js");
const operationalTables=["vehicles","vehicle_assignment_history","maintenance_records","fuel_budget_proposals","fuel_budget_items","vehicle_safety_withdrawals","maintenance_financial_requests","maintenance_reconciliations","fuel_budget_submissions","fuel_budget_decisions","trips","trip_authorizations","trip_dispatches","trip_execution","trip_expense_requests","trip_expense_payments","trip_advance_settlements","trip_expense_evidence_claims","fleet_documents","fleet_document_files","fleet_document_access_events","tenant_messages"];
const {assertTenantRuntime}=require("../config/tenant-runtime-guard.js");
const knownRoles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
class TenantAccessDenied extends Error {
 constructor(){super("Organization access denied");this.name="TenantAccessDenied";this.code="TENANT_ACCESS_DENIED";}
}
// Shared guard for both transaction implementations; no change to legacy semantics.
async function enterRestrictedOperationalRole(client,effect="write"){
   if(!["read","write"].includes(effect))throw Error("Invalid operational effect");
   const expected=effect==="read"?"fleet_master_operations_read":"fleet_master_operations";
   await client.query(effect==="read"?"SET LOCAL ROLE fleet_master_operations_read":"SET LOCAL ROLE fleet_master_operations");
   const {rows:[role]}=await client.query("SELECT current_user AS name,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolcanlogin FROM pg_roles WHERE rolname=current_user");
   if(!role||role.name!==expected||role.rolsuper||role.rolbypassrls||role.rolcreaterole||role.rolcreatedb||role.rolcanlogin)throw Error("Unsafe operational database role");
   const {rows:[check]}=await client.query("SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relrowsecurity AND NOT pg_has_role(current_user,c.relowner,'MEMBER') AND NOT pg_has_role(session_user,c.relowner,'MEMBER')",[operationalTables]);
   if(check.count!==operationalTables.length)throw Error("Operational RLS boundary missing");
   if(effect==="read") {
    // Check effective privileges, including PUBLIC and inherited grants, before
    // business SQL. Never grant row-lock UPDATE or sequence usage to readers.
    const {rows:[read]}=await client.query(`
      SELECT
        EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS membership,
        has_schema_privilege(current_user,'public','CREATE') AS schema_create,
        has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
        EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
          AND (has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES')
            OR has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER'))) AS mutation,
        EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind='S'
            AND has_sequence_privilege(current_user,c.oid,'USAGE,UPDATE')) AS sequence_write,
        has_column_privilege(current_user,'public.users','password','SELECT') AS password_read,
        has_any_column_privilege(current_user,'public.user_sessions','SELECT') AS session_read
    `);
    if(!read||read.membership||read.schema_create||read.database_create||read.mutation||
      read.sequence_write||read.password_read||read.session_read)throw Error("Unsafe read-only operational grants");
   }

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
  const restricted=process.env.TENANT_ONLY_MODE==="true";
  if(restricted)await assertTenantRuntime(client);
  const context=await resolveOrganizationContext(client,identity,organizationId,{lock:true});
  if(!context||!permitted.has(context.role))throw new TenantAccessDenied();
  await client.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[context.organizationId,context.membershipId]);
  // Tenant-only runtime must execute business SQL with a nonowner role.
  // The role name is a fixed server constant, never provided by a request.
  if(restricted)await enterRestrictedOperationalRole(client);
  const result=await work(client,context);
  if(restricted)await client.query("RESET ROLE");
  // Recheck time-based/session authority before commit. Authority rows remain locked.
  const current=await resolveOrganizationContext(client,identity,organizationId);
  if(!current||current.membershipId!==context.membershipId||current.role!==context.role)throw new TenantAccessDenied();
  const finalScope=(await client.query("SELECT current_setting('fmr.organization_id',true) AS organization_id,current_setting('fmr.membership_id',true) AS membership_id")).rows[0];
  if(finalScope.organization_id!==context.organizationId||finalScope.membership_id!==context.membershipId)throw Error("Tenant context changed during transaction");
  const committed=await client.query("COMMIT");begun=false;
  if(committed.command!=="COMMIT"){destroy=true;throw Error("Tenant transaction did not commit");}
  return result;
 }catch(error){
  if(begun){try{await client.query("ROLLBACK");}catch{destroy=true;}}
  else destroy=true;
  throw error;
 }finally{client.release(destroy);}
}
// Explicit candidate dispatch for migrated services only. Lazy loading avoids a
// cycle because the opaque transaction shares the role/scope guard above.
function withBusinessTenantTransaction(pool,access,{allowedRoles,effect,businessError},work){
 if(require("../config/privileged-mfa-candidate.js").candidateEnabled()){
  return require("./opaque-tenant-transaction.js").withOpaqueTenantTransaction(pool,access,{allowedRoles,effect,touch:true,businessError},work);
 }
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles},work);
}
module.exports={withTenantTransaction,TenantAccessDenied,enterRestrictedOperationalRole,withBusinessTenantTransaction};

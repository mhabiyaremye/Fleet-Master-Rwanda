"use strict";
const { candidateEnabled } = require("../config/privileged-mfa-candidate.js");
const { consumeOpaqueTransactionGrant }=require("./opaque-protected-request.js");
const { TenantAccessDenied }=require("./tenant-transaction.js");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const roles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);

// Intentionally no callback, global fleet query, role switching or tenant fallback.
// This role is a narrow profile probe, NOT the eventual full legacy application role.
async function assertLegacyProfileRuntime(client,expectedDatabase){
  const {rows:[r]}=await client.query(`
    SELECT current_database() AS database,current_user AS effective,session_user AS login,
      rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
      has_schema_privilege(session_user,'public','CREATE') AS schema_create,
      has_database_privilege(session_user,current_database(),'CREATE') AS database_create,
      EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>session_user AND pg_has_role(session_user,p.oid,'MEMBER')) AS membership,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND pg_has_role(session_user,c.relowner,'MEMBER')) AS owns_data,
      has_column_privilege(session_user,'public.users','password','SELECT') AS password_read,
      has_any_column_privilege(session_user,'public.vehicles','SELECT,INSERT,UPDATE,REFERENCES') AS fleet_access
    FROM pg_roles WHERE rolname=session_user`);
  if(!r || r.database!==expectedDatabase || r.effective!=="fleet_master_legacy_profile" ||
     r.login!==r.effective || r.rolsuper || r.rolbypassrls || r.rolcreaterole || r.rolcreatedb ||
     r.rolreplication || r.rolinherit || r.schema_create || r.database_create ||
     r.membership || r.owns_data || r.password_read || r.fleet_access)throw new TenantAccessDenied();
}
async function readOpaqueLegacyOwnProfile(pool,access,{expectedDatabase}={}){
  if(candidateEnabled())throw new TenantAccessDenied();
  if(process.env.TENANT_ONLY_MODE==="true" || process.env.TENANT_INTEGRATION_ENABLED==="true" ||
    typeof expectedDatabase!=="string" || !expectedDatabase ||
    access?.mode!=="legacy" || access.organizationId!==null || access.membershipId!==null ||
    !Number.isSafeInteger(access.identity?.userId) || access.identity.userId<1 || access.identity.userId>2147483647 ||
    typeof access.identity.sid!=="string" || !UUID.test(access.identity.sid) ||
    typeof access.sessionVersion!=="string" || !UUID.test(access.sessionVersion) || !roles.has(access.role) ||
    !consumeOpaqueTransactionGrant(access,pool,"read"))throw new TenantAccessDenied();
  let client,begun=false,committing=false,destroy=false;
  try{
    client=await pool.connect();
    await client.query("BEGIN");begun=true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
    await assertLegacyProfileRuntime(client,expectedDatabase);
    const {rows:[scope]}=await client.query("SELECT current_setting('fmr.organization_id',true) AS organization_id,current_setting('fmr.membership_id',true) AS membership_id");
    if(!scope||scope.organization_id||scope.membership_id){destroy=true;throw new TenantAccessDenied();}
    // Lock approved account first, then exact opaque session. Never take identity
    // or role from a request parameter, and never expose password fields.
    const {rows:[profile]}=await client.query("SELECT firstname,lastname,role FROM public.users WHERE id=$1 AND status='approved' FOR SHARE",[access.identity.userId]);
    if(!profile||profile.role!==access.role)throw new TenantAccessDenied();
    const args=[access.identity.sid,access.identity.userId,access.sessionVersion];
    const binding="s.id=$1 AND s.user_id=$2 AND s.session_version=$3 AND s.credential_kind='opaque_v1' AND s.organization_id IS NULL AND s.membership_id IS NULL";
    const locked=await client.query(`SELECT s.id FROM public.user_sessions s WHERE ${binding} FOR UPDATE`,args);
    if(locked.rowCount!==1)throw new TenantAccessDenied();
    const live=await client.query(`WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
      SELECT s.id FROM public.user_sessions s CROSS JOIN tick WHERE ${binding}
      AND s.revoked_at IS NULL AND s.created_at<=tick.instant AND s.last_activity_at<=tick.instant
      AND s.expires_at>tick.instant AND s.last_activity_at>tick.instant-INTERVAL '10 minutes'`,args);
    if(live.rowCount!==1)throw new TenantAccessDenied();
    // Non-touching read: polling must not renew inactivity.
    committing=true;
    const committed=await client.query("COMMIT");begun=false;
    if(committed.command!=="COMMIT"){destroy=true;throw Error("Commit not confirmed");}
    return Object.freeze({firstname:profile.firstname,lastname:profile.lastname,role:profile.role});
  }catch(error){
    if(begun){try{await client.query("ROLLBACK");}catch{destroy=true;}}
    if(committing||!begun)destroy=true;
    if(error instanceof TenantAccessDenied)throw error;
    const safe=new Error("Legacy profile transaction failed");safe.code="OPAQUE_TRANSACTION_FAILED";throw safe;
  }finally{if(client)client.release(destroy);}
}
module.exports={readOpaqueLegacyOwnProfile};

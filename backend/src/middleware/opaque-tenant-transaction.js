"use strict";
const { candidateEnabled, lockCandidateAssurance } = require("../config/privileged-mfa-candidate.js");
const { consumeOpaqueTransactionGrant } = require("./opaque-protected-request.js");
const { enterRestrictedOperationalRole, TenantAccessDenied } = require("./tenant-transaction.js");
const { assertTenantRuntime } = require("../config/tenant-runtime-guard.js");
const { validOrganizationId } = require("./organization-context.js");

const roles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function validGrant(access) {
  return access?.mode==="tenant" && Number.isSafeInteger(access.identity?.userId) &&
    access.identity.userId>0 && access.identity.userId<=2147483647 &&
    typeof access.identity.sid==="string" && UUID.test(access.identity.sid) &&
    typeof access.sessionVersion==="string" && UUID.test(access.sessionVersion) &&
    validOrganizationId(access.organizationId) && validOrganizationId(access.membershipId) &&
    roles.has(access.role);
}
async function scope(client) {
  const {rows:[row]}=await client.query("SELECT current_setting('fmr.organization_id',true) AS organization_id,current_setting('fmr.membership_id',true) AS membership_id");
  return row;
}
const validTime="s.revoked_at IS NULL AND s.created_at<=tick.instant AND s.last_activity_at<=tick.instant AND s.expires_at>tick.instant AND s.last_activity_at>tick.instant-INTERVAL '10 minutes'";
const binding="s.id=$1 AND s.user_id=$2 AND s.organization_id=$3 AND s.membership_id=$4 AND s.session_version=$5 AND s.credential_kind='opaque_v1'";
const parameters=access=>[access.identity.sid,access.identity.userId,access.organizationId,access.membershipId,access.sessionVersion];

async function lockAuthority(client,access,proof) {
  // Same lock ordering as the opaque session repository: account, membership/
  // organization, then session. Revocation and authority changes serialize.
  const account=await client.query("SELECT id FROM public.users WHERE id=$1 AND status='approved' FOR SHARE",[access.identity.userId]);
  if(account.rowCount!==1)throw new TenantAccessDenied();
  const {rows:[member]}=await client.query(`
    SELECT m.role,m.employee_id FROM public.organization_memberships m
    JOIN public.organizations o ON o.organization_id=m.organization_id
    WHERE m.user_id=$1 AND m.organization_id=$2 AND m.membership_id=$3
      AND m.status='approved' AND o.status='active' FOR SHARE OF m,o`,
    [access.identity.userId,access.organizationId,access.membershipId]);
  if(!member || member.role!==access.role || typeof member.employee_id!=="string" || !member.employee_id.trim())throw new TenantAccessDenied();
  if(proof && !await lockCandidateAssurance(client,{sid:access.identity.sid,version:access.sessionVersion,digest:proof.digest,
    userId:access.identity.userId,organizationId:access.organizationId,membershipId:access.membershipId,role:access.role}))throw new TenantAccessDenied();
  const session=await client.query(`SELECT s.id FROM public.user_sessions s WHERE ${binding}${proof?" AND s.token_digest=$6":""} FOR UPDATE`,
    proof?[...parameters(access),proof.digest]:parameters(access));
  if(session.rowCount!==1)throw new TenantAccessDenied();
  return Object.freeze({organizationId:access.organizationId,membershipId:access.membershipId,
    userId:access.identity.userId,employeeId:member.employee_id,role:member.role});
}
async function verifyTime(client,access,touch) {
  // DB clock evaluated after locks, again at final authorization; no stale
  // transaction_timestamp and no refresh of already expired sessions.
  const sql=touch
    ? `WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
       UPDATE public.user_sessions s SET last_activity_at=tick.instant FROM tick WHERE ${binding} AND ${validTime} RETURNING s.id`
    : `WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
       SELECT s.id FROM public.user_sessions s CROSS JOIN tick WHERE ${binding} AND ${validTime}`;
  if((await client.query(sql,parameters(access))).rowCount!==1)throw new TenantAccessDenied();
}

/** Inactive, tenant-only, trusted internal database work. Never pass HTTP body
 * as access or allowedRoles. Callback must use this client, explicit tenant
 * predicates, and must not commit, switch roles, or perform external effects.
 * One method-bound preflight grant, one transaction attempt; no automatic retries.
 * Read callbacks run under SELECT-only operational grants; trusted callbacks
 * must not reset roles or transaction control. This is not an arbitrary SQL sandbox.
 * Role-change rotation, MFA/step-up and route classification remain gates. */
async function withOpaqueTenantTransaction(pool,access,{allowedRoles,touch,effect,businessError}={},work) {
  const candidate=candidateEnabled();
  if(process.env.TENANT_ONLY_MODE!=="true" || !validGrant(access) ||
    !Array.isArray(allowedRoles) || !allowedRoles.length || !allowedRoles.every(role=>roles.has(role)) ||
    !allowedRoles.includes(access.role) || typeof touch!=="boolean" || typeof work!=="function")throw new TenantAccessDenied();
  const grant=consumeOpaqueTransactionGrant(access,pool,effect,candidate);
  if(!grant)throw new TenantAccessDenied();
  const proof=candidate?grant:null;
  let client,begun=false,destroy=false,committing=false,rejection,rolledBack=false;
  try {
    client=await pool.connect();
    await client.query("BEGIN");begun=true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
    await assertTenantRuntime(client);
    const initial=await scope(client);
    if(!initial||initial.organization_id||initial.membership_id){destroy=true;throw Error("Contaminated tenant context");}
    const context=await lockAuthority(client,access,proof);
    await verifyTime(client,access,false);
    await client.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[context.organizationId,context.membershipId]);
    await enterRestrictedOperationalRole(client,effect);
    let result;
    try{result=await work(client,context);}catch(error){
      // Only a service-declared domain rejection may retain its public code.
      // Do not expose driver/SQL errors or uncertain transaction outcomes.
      if(typeof businessError!=="function" || !(error instanceof businessError) ||
        !/^(NOT_FOUND|INVALID_[A-Z_]+|[A-Z_]+_CONFLICT)$/.test(error.code))throw error;
      rejection=error;
    }
    // Verify the callback did not alter effective role or transaction scope.
    const {rows:[effective]}=await client.query("SELECT current_user AS name");
    if(effective?.name!==(effect==="read"?"fleet_master_operations_read":"fleet_master_operations")){destroy=true;throw Error("Operational role changed");}
    await client.query("RESET ROLE");
    await assertTenantRuntime(client);
    const final=await scope(client);
    if(final?.organization_id!==context.organizationId||final?.membership_id!==context.membershipId){
      destroy=true;throw Error("Tenant scope changed");
    }
    // Authority locks are retained; recheck current fields and time at commit.
    const current=await lockAuthority(client,access,proof);
    if(current.employeeId!==context.employeeId)throw new TenantAccessDenied();
    await verifyTime(client,access,rejection?false:touch);
    if(rejection){
      const rollback=await client.query("ROLLBACK");begun=false;
      if(rollback.command!=="ROLLBACK"){destroy=true;throw Error("Rollback not confirmed");}
      rolledBack=true;
      throw rejection;
    }
    committing=true;
    const committed=await client.query("COMMIT");begun=false;
    if(committed.command!=="COMMIT"){destroy=true;throw Error("Commit not confirmed");}
    return result;
  }catch(error){
    if(rolledBack && error===rejection)throw error;
    if(begun){try{await client.query("ROLLBACK");}catch{destroy=true;}}
    if(committing||!begun)destroy=true;
    if(error instanceof TenantAccessDenied)throw error;
    // Avoid exposing SQL error details, credentials, or ambiguous mutation results.
    const safe=new Error("Authorized business transaction failed");
    safe.code="OPAQUE_TRANSACTION_FAILED";
    throw safe;
  }finally{if(client)client.release(destroy);}
}
module.exports={withOpaqueTenantTransaction};

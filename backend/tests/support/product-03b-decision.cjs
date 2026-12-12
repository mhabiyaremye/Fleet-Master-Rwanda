"use strict";
// Disposable CI fixture only: not imported by runtime, no arbitrary pool or
// database authority claims. The fixture login can write scratch memberships;
// this is NOT a proposed grant to any production/application role.
const {verifyTenantToken}=require("../../src/middleware/tenant-authentication.js");
const {membershipDecisionSchema,proposeMembershipDecision}=require("../../src/modules/accounts/tenant-membership-decision.mts");
const {positiveBigintIdSchema}=require("../../src/modules/accounts/account-contracts.cjs");
const deny=code=>Object.freeze({ok:false,code});
const authoritySql=`
 SELECT s.organization_id::text AS "organizationId",m.membership_id::text AS "membershipId",
 m.user_id AS "userId",m.role,m.status AS "membershipStatus",u.status AS "accountStatus",o.status AS "organizationStatus"
 FROM product03b.sessions s
 JOIN product03b.memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN product03b.users u ON u.user_id=m.user_id
 JOIN product03b.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=$1 AND s.user_id=$2 AND s.organization_id=$3 AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL
 AND u.status='approved' AND o.status='active'`;
async function decide(pool,secret,token,requestedId,body){
 if(process.env.CI!=="true"||process.env.RUN_PRODUCT03B_INTEGRATION!=="1")throw Error("CI fixture only");
 const id=positiveBigintIdSchema.safeParse(requestedId),input=membershipDecisionSchema.safeParse(body);
 if(!id.success||!input.success)return deny("INVALID_MEMBERSHIP_DECISION");
 const access=verifyTenantToken(token,secret);
 if(!access)return deny("MEMBERSHIP_ACCESS_DENIED");
 const client=await pool.connect();let begun=false,destroy=false,committing=false;
 try{
  await client.query("BEGIN");begun=true;
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='10s'");
  const {rows:[guard]}=await client.query(`SELECT current_database() AS db,session_user AS login,current_user AS effective,
   rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited
   FROM pg_roles WHERE rolname=current_user`);
  if(!guard||guard.db!=="fleet_master_product03b_test"||guard.login!=="fmr_product03b_fixture"||guard.effective!==guard.login||
    guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole||guard.rolcreatedb||guard.rolinherit||guard.inherited){destroy=true;throw Error("Unsafe scratch connection");}
  const args=[access.identity.sid,access.identity.userId,access.organizationId];
  const a=(await client.query(authoritySql+" FOR SHARE OF s,m,u,o",args)).rows[0];
  const rollback=async result=>{const rolled=await client.query("ROLLBACK");begun=false;if(rolled.command!=="ROLLBACK"){destroy=true;throw Error("Rollback not confirmed");}return result;};
  if(!a)return await rollback(deny("MEMBERSHIP_ACCESS_DENIED"));
  // Same organization only, exact bigint string, lock target and target global state.
  const t=(await client.query(`SELECT m.organization_id::text AS "organizationId",m.membership_id::text AS "membershipId",
   m.user_id AS "userId",m.role,m.status AS "membershipStatus",u.status AS "accountStatus",m.employee_id AS "employeeId"
   FROM product03b.memberships m JOIN product03b.users u ON u.user_id=m.user_id
   WHERE m.organization_id=$1 AND m.membership_id=$2 FOR UPDATE OF m FOR SHARE OF u`,[a.organizationId,id.data])).rows[0];
  const result=proposeMembershipDecision(a,t,id.data,input.data);
  if(!result.ok)return await rollback(result);
  const p=result.proposal;
  const update=await client.query(`UPDATE product03b.memberships SET status=$3,role=$4
   WHERE organization_id=$1 AND membership_id=$2 AND status='pending' AND role IS NOT DISTINCT FROM $5
   RETURNING status,role`,[p.organizationId,p.targetMembershipId,p.nextStatus,p.nextRole,p.previousRole]);
  if(update.rowCount!==1||update.rows[0].status!==p.nextStatus||update.rows[0].role!==p.nextRole)throw Error("Membership transition mismatch");
  const audit=await client.query(`INSERT INTO product03b.decisions(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING decided_at`,
   [p.organizationId,p.targetMembershipId,p.actorMembershipId,p.action,p.expectedStatus,p.nextStatus,p.previousRole,p.nextRole]);
  if(audit.rowCount!==1||!(audit.rows[0].decided_at instanceof Date))throw Error("Audit insert mismatch");
  const again=(await client.query(authoritySql,args)).rows[0];
  if(!verifyTenantToken(token,secret)||!again||again.membershipId!==a.membershipId||again.userId!==a.userId)return await rollback(deny("MEMBERSHIP_ACCESS_DENIED"));
  committing=true;
  const committed=await client.query("COMMIT");
  if(committed.command!=="COMMIT")throw Error("Commit not confirmed");
  begun=false;committing=false;
  return Object.freeze({ok:true,proposal:p,decidedAt:audit.rows[0].decided_at.toISOString()});
 }catch(e){
  if(committing){destroy=true;throw new Error("Membership decision outcome unknown; do not replay",{cause:e});}
  if(begun){try{const rolled=await client.query("ROLLBACK");if(rolled.command!=="ROLLBACK")destroy=true;}catch{destroy=true;}}
  else destroy=true;
  throw e;
 }finally{client.release(destroy);}
}
module.exports={decide};

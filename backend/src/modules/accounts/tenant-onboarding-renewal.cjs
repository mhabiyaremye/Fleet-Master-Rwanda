"use strict";
const {randomUUID,randomBytes}=require("node:crypto");
const {z}=require("zod");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {verifyTenantToken}=require("../../middleware/tenant-authentication.js");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const {sealInvitationDelivery}=require("./invitation-delivery-envelope.cjs");
const {enabled:invitationIntegrationEnabled}=require("../../config/invitation-integration-executor.cjs");
const deny=()=>({ok:false,code:"CREDENTIAL_RENEWAL_DENIED"});
const deniedSchema=z.strictObject({ok:z.literal(false),code:z.literal("CREDENTIAL_RENEWAL_DENIED")});
const base={ok:z.literal(true),organizationId:positiveBigintIdSchema,previousId:z.uuid(),email:z.string().min(3).max(254),expiresAt:z.iso.datetime()};
const invitationResult=z.discriminatedUnion("ok",[deniedSchema,z.strictObject({...base,invitationId:z.uuid()})]);
const verificationResult=z.discriminatedUnion("ok",[deniedSchema,z.strictObject({...base,challengeId:z.uuid()})]);
const accessSchema=z.strictObject({identity:z.strictObject({userId:z.number().int().min(1).max(2147483647),sid:z.uuid()}),organizationId:positiveBigintIdSchema});
const challengeScope=z.strictObject({organizationId:positiveBigintIdSchema,challengeId:z.uuid()});
function allowed(role){
 const e=process.env;
 const isolated=e.CI==="true"&&e.RUN_PRODUCT03C_INTEGRATION==="1"&&e.NODE_ENV!=="production"&&!e.DATABASE_URL&&e.db_host==="127.0.0.1"&&e.db_name==="fleet_master_assignment_test";
 return isolated||(e.ONB08_RENEWAL_INTEGRATION==="true"&&(role==="fleet_master_invitation_executor"&&invitationIntegrationEnabled(e)||role==="fleet_master_email_challenge_issuer"&&require("../../config/email-verification-integration-executor.cjs").enabled(e)));
}
async function execute(pool,role,work){
 if(!allowed(role))throw Error("Disposable credential renewal only");
 const guardSchema=z.strictObject({effective:z.literal(role),login:z.literal(role),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted renewal executor required");}
  const result=await work(client);
  if(!result.ok){if((await client.query("ROLLBACK")).command!=="ROLLBACK"){destroy=true;throw Error("Rollback unconfirmed");}return deny();}
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Renewal commit unconfirmed");
  return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Credential renewal outcome unconfirmed; do not retry");}
  try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}
  if(!destroy&&e?.code==="FM001")return deny();
  throw Error("Credential renewal unavailable");
 }finally{client.release(destroy);}
}
// Unmounted CI adapters. Return replacement credential only to trusted test code.
async function renewExpiredInvitation(pool,jwtSecret,token,previousId,delivery=null){
 if(!allowed("fleet_master_invitation_executor"))throw Error("Disposable credential renewal only");
 if(!z.uuid().safeParse(previousId).success)return deny();
 const authenticate=()=>accessSchema.safeParse(typeof token==="string"?verifyTenantToken(token,jwtSecret):null);
 const access=authenticate();if(!access.success)return deny();
 const {identity,organizationId}=access.data,invitationId=randomUUID(),secret=randomBytes(32).toString("base64url");
 const result=await execute(pool,"fleet_master_invitation_executor",async client=>{
  const q=await client.query("SELECT fmr_onboarding.renew_invitation($1::uuid,$2::integer,$3::bigint,$4::uuid,$5::uuid,$6::text) AS result",[identity.sid,identity.userId,organizationId,previousId,invitationId,invitationDigest(secret)]);
  if(q.rows.length!==1)throw Error("Renewal cardinality mismatch");
  const r=invitationResult.parse(q.rows[0].result);
  if(r.ok&&(r.organizationId!==organizationId||r.previousId!==previousId||r.invitationId!==invitationId))throw Error("Renewal scope mismatch");
  if(!r.ok||!authenticate().success)return deny();
  if(delivery!==null){
   const e=sealInvitationDelivery(delivery.key,delivery.keyId,{organizationId,invitationId},{email:r.email,secret,expiresAt:r.expiresAt});
   const queued=await client.query("SELECT fmr_onboarding.enqueue_invitation($1::uuid,$2::integer,$3::bigint,$4::uuid,$5::text,$6::text,$7::text,$8::text) AS queued",[identity.sid,identity.userId,organizationId,invitationId,e.keyId,e.nonce,e.tag,e.ciphertext]);
   if(queued.rows.length!==1||queued.rows[0].queued!==true||!authenticate().success)throw Error("Renewal delivery not confirmed");
  }
  return r;
 });
 return result.ok?(delivery===null?{...result,secret}:{...result,deliveryStatus:"queued"}):result;
}
async function renewExpiredEmailChallenge(pool,scope){
 if(!allowed("fleet_master_email_challenge_issuer"))throw Error("Disposable credential renewal only");
 const input=challengeScope.safeParse(scope);if(!input.success)return deny();
 const {organizationId,challengeId:previousId}=input.data,challengeId=randomUUID(),secret=randomBytes(32).toString("base64url");
 const result=await execute(pool,"fleet_master_email_challenge_issuer",async client=>{
  const q=await client.query("SELECT fmr_onboarding.renew_email_challenge($1::bigint,$2::uuid,$3::uuid,$4::text) AS result",[organizationId,previousId,challengeId,invitationDigest(secret)]);
  if(q.rows.length!==1)throw Error("Renewal cardinality mismatch");
  const r=verificationResult.parse(q.rows[0].result);
  if(r.ok&&(r.organizationId!==organizationId||r.previousId!==previousId||r.challengeId!==challengeId||!r.email.endsWith("@example.invalid")))throw Error("Renewal scope mismatch");
  return r;
 });
 return result.ok?{...result,secret}:result;
}
module.exports={renewExpiredInvitation,renewExpiredEmailChallenge};

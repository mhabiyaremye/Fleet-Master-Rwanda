"use strict";
const {randomBytes,randomUUID}=require("node:crypto");
const {z}=require("zod");
const {verifyTenantToken}=require("../../middleware/tenant-authentication.js");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {invitationInputSchema}=require("./tenant-onboarding-policy.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const {sealInvitationDelivery}=require("./invitation-delivery-envelope.cjs");
const accessSchema=z.strictObject({identity:z.strictObject({userId:z.number().int().min(1).max(2147483647),sid:z.uuid()}),organizationId:positiveBigintIdSchema});
const guardSchema=z.strictObject({effective:z.literal("fleet_master_invitation_executor"),login:z.literal("fleet_master_invitation_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
const resultSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_INVITATION_INPUT","ONBOARDING_ACCESS_DENIED","INVITATION_CONFLICT"])}),
 z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,invitationId:z.uuid(),actorMembershipId:positiveBigintIdSchema,expiresAt:z.iso.datetime()})
]);
const deny=code=>({ok:false,code});
// Unmounted, execute-only application adapter. Never deliver a credential
// before a confirmed commit; never automatically retry an uncertain commit.
async function issueTenantInvitation(pool,jwtSecret,token,body,delivery=null){
 if(delivery!==null&&(process.env.CI!=="true"||process.env.RUN_PRODUCT03C_INTEGRATION!=="1"||process.env.NODE_ENV==="production"||process.env.DATABASE_URL))throw Error("Disposable delivery only");
 const input=invitationInputSchema.safeParse(body);
 if(!input.success)return deny("INVALID_INVITATION_INPUT");
 const authenticate=()=>accessSchema.safeParse(typeof token==="string"?verifyTenantToken(token,jwtSecret):null);
 const access=authenticate();
 if(!access.success)return deny("ONBOARDING_ACCESS_DENIED");
 const {identity,organizationId}=access.data;
 const invitationId=randomUUID(),secret=randomBytes(32).toString("base64url");
 const client=await pool.connect();let begun=false,committing=false,destroy=false;
 try{
  await client.query("BEGIN");begun=true;
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted invitation executor required");}
  const q=await client.query("SELECT fmr_onboarding.issue($1::uuid,$2::integer,$3::bigint,$4::uuid,$5::text,$6::text,$7::text,$8::text) AS result",[identity.sid,identity.userId,organizationId,invitationId,input.data.email,input.data.employeeId,input.data.role,invitationDigest(secret)]);
  if(q.rows.length!==1)throw Error("Unexpected invitation cardinality");
  const result=resultSchema.parse(q.rows[0].result);
  if(result.ok&&(result.organizationId!==organizationId||result.invitationId!==invitationId))throw Error("Invitation identity mismatch");
  if(!result.ok||!authenticate().success){
   const rollback=await client.query("ROLLBACK");begun=false;if(rollback.command!=="ROLLBACK"){destroy=true;throw Error("Rollback not confirmed");}
   return result.ok?deny("ONBOARDING_ACCESS_DENIED"):result;
  }
  if(delivery!==null){
   const e=sealInvitationDelivery(delivery.key,delivery.keyId,{organizationId,invitationId},{email:input.data.email,secret,expiresAt:result.expiresAt});
   const queued=await client.query("SELECT fmr_onboarding.enqueue_invitation($1::uuid,$2::integer,$3::bigint,$4::uuid,$5::text,$6::text,$7::text,$8::text) AS queued",[identity.sid,identity.userId,organizationId,invitationId,e.keyId,e.nonce,e.tag,e.ciphertext]);
   if(queued.rows.length!==1||queued.rows[0].queued!==true||!authenticate().success)throw Error("Invitation delivery not confirmed");
  }
  committing=true;
  const committed=await client.query("COMMIT");
  if(committed.command!=="COMMIT")throw Error("Invitation commit not confirmed");
  begun=false;committing=false;
  return delivery===null?{...result,secret}:{...result,deliveryStatus:"queued"};
 }catch(e){
  if(committing){destroy=true;throw Error("Invitation outcome unknown; do not retry",{cause:e});}
  if(begun){try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}}else destroy=true;
  throw e;
 }finally{client.release(destroy);}
}
module.exports={issueTenantInvitation};

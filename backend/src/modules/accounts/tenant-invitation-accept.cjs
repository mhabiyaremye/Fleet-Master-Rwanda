"use strict";
const {z}=require("zod");
const {verifyTenantToken}=require("../../middleware/tenant-authentication.js");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const inputSchema=z.strictObject({invitationId:z.uuid(),secret:z.string()});
const guardSchema=z.strictObject({effective:z.literal("fleet_master_invite_accept_executor"),login:z.literal("fleet_master_invite_accept_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
const resultSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.literal("INVITATION_ACCEPTANCE_DENIED")}),
 z.strictObject({ok:z.literal(true),invitationId:z.uuid(),organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,status:z.literal("pending")})
]);
const denied=()=>({ok:false,code:"INVITATION_ACCEPTANCE_DENIED"});
// Existing authenticated accounts only. Unmounted: no public claim route,
// email delivery, password registration, automatic approval or session issuance.
async function acceptExistingInvitation(pool,jwtSecret,token,body){
 const parsed=inputSchema.safeParse(body);
 if(!parsed.success)return denied();
 const digest=invitationDigest(parsed.data.secret);
 const authenticate=()=>typeof token==="string"?verifyTenantToken(token,jwtSecret):null;
 const access=authenticate();
 if(!digest||!access)return denied();
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted invitation acceptance executor required");}
  const q=await client.query("SELECT fmr_onboarding.accept_existing($1::uuid,$2::integer,$3::bigint,$4::uuid,$5::text) AS result",[access.identity.sid,access.identity.userId,access.organizationId,parsed.data.invitationId,digest]);
  if(q.rows.length!==1)throw Error("Unexpected acceptance cardinality");
  const result=resultSchema.parse(q.rows[0].result);
  if(result.ok&&result.invitationId!==parsed.data.invitationId)throw Error("Invitation acceptance identity mismatch");
  if(!result.ok||!authenticate()){
   if((await client.query("ROLLBACK")).command!=="ROLLBACK"){destroy=true;throw Error("Rollback unconfirmed");}
   return denied();
  }
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Acceptance commit unconfirmed");
  return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Invitation acceptance outcome unknown; do not retry");}
  try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}
  if(!destroy&&e?.code==="FM001")return denied();
  throw e;
 }finally{client.release(destroy);}
}
module.exports={acceptExistingInvitation};

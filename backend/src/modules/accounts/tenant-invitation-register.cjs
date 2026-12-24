"use strict";
const bcrypt=require("bcryptjs");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {assertCandidateOnboardingExecutor}=require("../../config/candidate-onboarding.js");
const {z}=require("zod");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const name=z.string().min(1).refine(value=>value===value.trim()&&Buffer.byteLength(value,"utf8")<=200&&!/[\x00-\x1f\x7f]/.test(value));
const inputSchema=z.strictObject({invitationId:z.uuid(),secret:z.string().length(43),firstname:name,lastname:name,password:z.string().min(12).refine(value=>Buffer.byteLength(value,"utf8")<=72&&!value.includes("\0"))});
const guardSchema=z.strictObject({effective:z.literal("fleet_master_invite_register_executor"),login:z.literal("fleet_master_invite_register_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
const resultSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.literal("INVITATION_REGISTRATION_DENIED")}),
 z.strictObject({ok:z.literal(true),invitationId:z.uuid(),organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,status:z.literal("pending")})
]);
const denied=()=>({ok:false,code:"INVITATION_REGISTRATION_DENIED"});
// Unmounted internal capability: synthetic credential possession in CI is not
// production mailbox verification. No public registration, login or activation.
async function registerInvitedEmployee(pool,body){
 const parsed=inputSchema.safeParse(body);
 if(!parsed.success)return denied();
 const digest=invitationDigest(parsed.data.secret);
 if(!digest)return denied();
 const hash=await bcrypt.hash(parsed.data.password,12);
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const g=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(g.rows.length!==1||!guardSchema.safeParse(g.rows[0]).success){destroy=true;throw Error("Restricted registration executor required");}
  if(candidateEnabled())await assertCandidateOnboardingExecutor(client,"fleet_master_invite_register_executor");
  const q=await client.query("SELECT fmr_onboarding.register_new($1::uuid,$2::text,$3::text,$4::text,$5::text) AS result",[parsed.data.invitationId,digest,parsed.data.firstname,parsed.data.lastname,hash]);
  if(q.rows.length!==1)throw Error("Unexpected registration cardinality");
  const result=resultSchema.parse(q.rows[0].result);
  if(result.ok&&result.invitationId!==parsed.data.invitationId)throw Error("Registration identity mismatch");
  if(!result.ok){
   if((await client.query("ROLLBACK")).command!=="ROLLBACK"){destroy=true;throw Error("Rollback unconfirmed");}
   return denied();
  }
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Registration commit unconfirmed");
  return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Invitation registration outcome unknown; do not retry");}
  try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}
  if(!destroy&&e?.code==="FM001")return denied();
  throw e;
 }finally{client.release(destroy);}
}
module.exports={registerInvitedEmployee};

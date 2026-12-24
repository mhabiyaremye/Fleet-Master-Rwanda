"use strict";
const {randomUUID,randomBytes}=require("node:crypto");
const {z}=require("zod");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {assertCandidateOnboardingExecutor}=require("../../config/candidate-onboarding.js");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const denied=()=>({ok:false,code:"EMAIL_CHALLENGE_DENIED"});
const scopeSchema=z.strictObject({organizationId:positiveBigintIdSchema,invitationId:z.uuid()});
const claimSchema=z.strictObject({challengeId:z.uuid(),secret:z.string().length(43)});
const denySchema=z.strictObject({ok:z.literal(false),code:z.literal("EMAIL_CHALLENGE_DENIED")});
const issueSchema=z.discriminatedUnion("ok",[denySchema,z.strictObject({ok:z.literal(true),challengeId:z.uuid(),organizationId:positiveBigintIdSchema,invitationId:z.uuid(),email:z.string().endsWith("@example.invalid"),expiresAt:z.iso.datetime()})]);
const consumeSchema=z.discriminatedUnion("ok",[denySchema,z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,accountStatus:z.literal("approved"),membershipStatus:z.literal("pending")})]);
function allowed(){
 const env=process.env;
 const isolated=env.CI==="true"&&env.RUN_PRODUCT03C_INTEGRATION==="1"&&env.NODE_ENV!=="production"&&!env.DATABASE_URL&&env.db_host==="127.0.0.1"&&env.db_name==="fleet_master_assignment_test";
 return candidateEnabled()||isolated||require("../../config/email-verification-integration-executor.cjs").enabled(env);
}
async function execute(pool,role,work){
 if(!allowed())throw Error("Disposable email challenge integration only");
 const guardSchema=z.strictObject({effective:z.literal(role),login:z.literal(role),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted email challenge executor required");}
  if(candidateEnabled())await assertCandidateOnboardingExecutor(client,role);
  const result=await work(client);
  if(!result.ok){if((await client.query("ROLLBACK")).command!=="ROLLBACK"){destroy=true;throw Error("Rollback unconfirmed");}return denied();}
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Email challenge commit unconfirmed");
  return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Email challenge outcome unconfirmed; do not retry");}
  try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}
  if(!destroy&&e?.code==="FM001")return denied();
  throw Error("Email challenge unavailable");
 }finally{client.release(destroy);}
}
// The issuer is trusted test infrastructure only. Never return this secret
// through a public registration response or use a real recipient.
async function issueEmailChallenge(pool,scope){
 if(!allowed())throw Error("Disposable email challenge integration only");
 const input=scopeSchema.safeParse(scope);if(!input.success)return denied();
 const challengeId=randomUUID(),secret=randomBytes(32).toString("base64url");
 const result=await execute(pool,"fleet_master_email_challenge_issuer",async client=>{
  const q=await client.query("SELECT fmr_onboarding.issue_email_challenge($1::bigint,$2::uuid,$3::uuid,$4::text) AS result",[scope.organizationId,scope.invitationId,challengeId,invitationDigest(secret)]);
  if(q.rows.length!==1)throw Error("Unexpected issuance cardinality");
  const r=issueSchema.parse(q.rows[0].result);
  if(r.ok&&(r.challengeId!==challengeId||r.organizationId!==scope.organizationId||r.invitationId!==scope.invitationId))throw Error("Email challenge scope mismatch");
  return r;
 });
 return result.ok?{...result,secret}:result;
}
async function consumeEmailChallenge(pool,body){
 if(!allowed())throw Error("Disposable email challenge integration only");
 const input=claimSchema.safeParse(body);if(!input.success)return denied();
 const digest=invitationDigest(input.data.secret);if(!digest)return denied();
 return execute(pool,"fleet_master_email_challenge_consumer",async client=>{
  const q=await client.query("SELECT fmr_onboarding.consume_email_challenge($1::uuid,$2::text) AS result",[input.data.challengeId,digest]);
  if(q.rows.length!==1)throw Error("Unexpected consumption cardinality");
  return consumeSchema.parse(q.rows[0].result);
 });
}
module.exports={issueEmailChallenge,consumeEmailChallenge};

"use strict";
const {randomUUID}=require("node:crypto");
const {z}=require("zod");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {openInvitationDelivery}=require("./invitation-delivery-envelope.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const scopeSchema=z.strictObject({organizationId:positiveBigintIdSchema,invitationId:z.uuid()});
const claimSchema=z.discriminatedUnion("ok",[z.strictObject({ok:z.literal(false)}),z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,invitationId:z.uuid(),attemptId:z.uuid(),email:z.string(),digest:z.string().regex(/^[0-9a-f]{64}$/),expiresAt:z.iso.datetime(),envelope:z.unknown()})]);
const guardSchema=z.strictObject({effective:z.literal("fleet_master_delivery_worker_executor"),login:z.literal("fleet_master_delivery_worker_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
function allowed(){
 const env=process.env;
 const isolated=env.CI==="true"&&env.RUN_PRODUCT03C_INTEGRATION==="1"&&env.NODE_ENV!=="production"&&!env.DATABASE_URL&&env.db_host==="127.0.0.1"&&env.db_name==="fleet_master_assignment_test";
 return isolated||(env.ONB08_RENEWAL_INTEGRATION==="true"&&require("../../config/email-verification-integration-executor.cjs").enabled(env));
}
// Explicit one-shot synthetic mailbox delivery. No provider, network, worker
// loop or retry. A claim acknowledged ambiguously is never sent.
async function processSyntheticDelivery(pool,key,keyId,input,mailbox){
 if(!allowed()||!(mailbox instanceof Map)||!Buffer.isBuffer(key)||key.length!==32)throw Error("Disposable delivery processing only");
 const scope=scopeSchema.parse(input),attemptId=randomUUID();
 const client=await pool.connect();let destroy=false;
 try{
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted worker required");}
  await client.query("SET lock_timeout='5s'; SET statement_timeout='15s'");
  const raw=await client.query("SELECT fmr_onboarding.claim_delivery($1::bigint,$2::uuid,$3::uuid) AS result",[scope.organizationId,scope.invitationId,attemptId]);
  if(raw.rows.length!==1)throw Error("Claim unconfirmed");
  const claim=claimSchema.parse(raw.rows[0].result);
  if(!claim.ok)return {ok:false,status:"not_claimed"};
  if(claim.organizationId!==scope.organizationId||claim.invitationId!==scope.invitationId||claim.attemptId!==attemptId)throw Error("Claim scope mismatch");
  let payload,status="blocked";
  try{
   payload=openInvitationDelivery(key,keyId,scope,claim.envelope);
   if(payload.email!==claim.email||invitationDigest(payload.secret)!==claim.digest||payload.expiresAt!==claim.expiresAt||Date.parse(claim.expiresAt)<=Date.now()||!payload.email.endsWith("@example.invalid"))throw Error("Delivery binding invalid");
  }catch{payload=null;}
  if(payload){
   // This Map is the only transport. A real provider needs a separately
   // qualified final eligibility check and uncertain-send reconciliation.
   try{
    if(mailbox.has(attemptId))throw Error("Duplicate synthetic attempt");
    mailbox.set(attemptId,Object.freeze({...scope,...payload}));
    status="simulated_delivered";
   }catch{status="unconfirmed";}
  }
  const done=await client.query("SELECT fmr_onboarding.finish_delivery($1::bigint,$2::uuid,$3::uuid,$4::text) AS finished",[scope.organizationId,scope.invitationId,attemptId,status]);
  if(done.rows.length!==1||done.rows[0].finished!==true)throw Error("Delivery outcome unconfirmed");
  return {ok:status==="simulated_delivered",status,attemptId};
 }catch{destroy=true;throw Error("Delivery processing outcome unconfirmed; do not retry");}
 finally{if(!destroy){try{await client.query("RESET lock_timeout; RESET statement_timeout");}catch{destroy=true;}}client.release(destroy);}
}
module.exports={processSyntheticDelivery};

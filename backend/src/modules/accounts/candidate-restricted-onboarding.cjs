"use strict";
// Fixed disposable-only privileged consumers. Never use general runtime grants
// for membership decisions or the invitation/delivery outbox.
const {randomUUID,randomBytes}=require("node:crypto");
const {z}=require("zod");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {assertCandidateOnboardingExecutor}=require("../../config/candidate-onboarding.js");
const {consumeOpaqueTransactionGrant}=require("../../middleware/opaque-protected-request.js");
const {positiveBigintIdSchema,operationalRoleSchema}=require("./account-contracts.cjs");
const {invitationInputSchema}=require("./tenant-onboarding-policy.cjs");
const {membershipDecisionSchema}=require("./tenant-membership-decision.mts");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const {sealInvitationDelivery}=require("./invitation-delivery-envelope.cjs");
const invitationSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_INVITATION_INPUT","ONBOARDING_ACCESS_DENIED","INVITATION_CONFLICT"])}),
 z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,invitationId:z.uuid(),actorMembershipId:positiveBigintIdSchema,expiresAt:z.iso.datetime()})
]);
const decisionSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_MEMBERSHIP_DECISION","MEMBERSHIP_ACCESS_DENIED","MEMBERSHIP_NOT_FOUND","MEMBERSHIP_STATE_CONFLICT"])}),
 z.strictObject({ok:z.literal(true),decidedAt:z.iso.datetime(),proposal:z.strictObject({
  organizationId:positiveBigintIdSchema,actorMembershipId:positiveBigintIdSchema,targetMembershipId:positiveBigintIdSchema,
  action:z.enum(["approve","reject"]),expectedStatus:z.literal("pending"),nextStatus:z.enum(["approved","rejected"]),
  previousRole:operationalRoleSchema.nullable(),nextRole:operationalRoleSchema.nullable()
 })})
]);
const denied=code=>({ok:false,code});
function configuredInvitation(config){
 return Boolean(config?.invitation&&typeof config.invitation.connect==="function"&&Buffer.isBuffer(config.delivery?.key)&&config.delivery.key.length===32&&typeof config.delivery.keyId==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(config.delivery.keyId));
}
function configuredMembership(config){return Boolean(config?.membership&&typeof config.membership.connect==="function");}
async function restrictedMutation(runtime,executor,executorRole,access,denial,work){
 if(!candidateEnabled()||access?.mode!=="tenant"||access.role!=="admin")return denied(denial);
 const proof=consumeOpaqueTransactionGrant(access,runtime,"write",true);
 if(!proof)return denied(denial);
 const client=await executor.connect();let begun=false,committing=false,destroy=false;
 const rollback=async()=>{const r=await client.query("ROLLBACK");begun=false;if(r.command!=="ROLLBACK"){destroy=true;throw Error("Restricted rollback unconfirmed");}};
 try{
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  await assertCandidateOnboardingExecutor(client,executorRole);
  const args=[access.identity.sid,access.sessionVersion,proof.digest,access.identity.userId,access.organizationId,access.membershipId];
  const result=await work(client,args);
  if(!result.ok){await rollback();return result;}
  committing=true;
  const committed=await client.query("COMMIT");
  if(committed.command!=="COMMIT")throw Error("Restricted commit unconfirmed");
  begun=false;committing=false;return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Restricted outcome unknown; do not repeat",{cause:e});}
  if(begun){try{await rollback();}catch{destroy=true;}}
  else destroy=true;
  if(!destroy&&e?.code==="FM001")return denied(denial);
  throw e;
 }finally{client.release(destroy);}
}
async function issueCandidateInvitation(runtime,config,access,body){
 if(!configuredInvitation(config))throw Error("Candidate invitation unavailable");
 const input=invitationInputSchema.safeParse(body);
 if(!input.success)return denied("INVALID_INVITATION_INPUT");
 return restrictedMutation(runtime,config.invitation,"fleet_master_c5_invitation_ci",access,"ONBOARDING_ACCESS_DENIED",async(client,args)=>{
  const invitationId=randomUUID(),secret=randomBytes(32).toString("base64url"),v=input.data;
  const q=await client.query("SELECT fmr_onboarding.c5_issue($1::uuid,$2::uuid,$3::bytea,$4::integer,$5::bigint,$6::bigint,$7::uuid,$8::text,$9::text,$10::text,$11::text) AS result",
    [...args,invitationId,v.email,v.employeeId,v.role,invitationDigest(secret)]);
  if(q.rows.length!==1)throw Error("Unexpected invitation cardinality");
  const result=invitationSchema.parse(q.rows[0].result);
  if(!result.ok)return result;
  if(result.organizationId!==access.organizationId||result.invitationId!==invitationId||result.actorMembershipId!==access.membershipId)throw Error("Invitation authority mismatch");
  const envelope=sealInvitationDelivery(config.delivery.key,config.delivery.keyId,{organizationId:access.organizationId,invitationId},{email:v.email,secret,expiresAt:result.expiresAt});
  const queued=await client.query("SELECT fmr_onboarding.c5_enqueue($1::uuid,$2::uuid,$3::bytea,$4::integer,$5::bigint,$6::bigint,$7::uuid,$8::text,$9::text,$10::text,$11::text) AS queued",
    [...args,invitationId,envelope.keyId,envelope.nonce,envelope.tag,envelope.ciphertext]);
  if(queued.rows.length!==1||queued.rows[0].queued!==true)throw Error("Invitation delivery not confirmed");
  return {...result,deliveryStatus:"queued"};
 });
}
async function decideCandidateMembership(runtime,config,access,target,body){
 if(!configuredMembership(config))throw Error("Candidate membership decision unavailable");
 const id=positiveBigintIdSchema.safeParse(target),input=membershipDecisionSchema.safeParse(body);
 if(!id.success||!input.success)return denied("INVALID_MEMBERSHIP_DECISION");
 return restrictedMutation(runtime,config.membership,"fleet_master_c5_membership_ci",access,"MEMBERSHIP_ACCESS_DENIED",async(client,args)=>{
  const v=input.data;
  const q=await client.query("SELECT fmr_membership.c5_decide($1::uuid,$2::uuid,$3::bytea,$4::integer,$5::bigint,$6::bigint,$7::bigint,$8::text,$9::text) AS result",
    [...args,id.data,v.action,v.action==="approve"?v.role:null]);
  if(q.rows.length!==1)throw Error("Unexpected decision cardinality");
  const result=decisionSchema.parse(q.rows[0].result);
  if(!result.ok)return result;
  const p=result.proposal;
  if(p.organizationId!==access.organizationId||p.actorMembershipId!==access.membershipId||p.targetMembershipId!==id.data||
    p.actorMembershipId===p.targetMembershipId||p.action!==v.action||
    (v.action==="approve"?(p.nextStatus!=="approved"||p.nextRole!==v.role):(p.nextStatus!=="rejected"||p.nextRole!==p.previousRole)))throw Error("Decision authority mismatch");
  return result;
 });
}
const status=Object.freeze({INVALID_INVITATION_INPUT:400,ONBOARDING_ACCESS_DENIED:403,INVITATION_CONFLICT:409,INVALID_MEMBERSHIP_DECISION:400,MEMBERSHIP_ACCESS_DENIED:403,MEMBERSHIP_NOT_FOUND:404,MEMBERSHIP_STATE_CONFLICT:409});
function candidateRestrictedHttp(runtime,kind){
 const invite=kind==="invitation";
 if(!invite&&kind!=="membership")throw TypeError("Invalid restricted consumer");
 return async(req,res)=>{
  const config=req.app.locals.c5Restricted;
  try{
   if(invite?!configuredInvitation(config):!configuredMembership(config))return res.status(403).json({success:false,code:"ACCESS_DENIED"});
   if(!req.is("application/json")||Object.keys(req.query).length)return res.status(400).json({success:false,code:invite?"INVALID_INVITATION_INPUT":"INVALID_MEMBERSHIP_DECISION"});
   const result=invite?await issueCandidateInvitation(runtime,config,req.opaqueAccess,req.body):await decideCandidateMembership(runtime,config,req.opaqueAccess,req.params.membershipId,req.body);
   if(!result.ok)return res.status(status[result.code]??500).json({success:false,code:result.code});
   return res.status(invite?201:200).json({success:true,[invite?"invitation":"decision"]:result});
  }catch{return res.status(503).json({success:false,code:invite?"INVITATION_OUTCOME_UNCONFIRMED":"MEMBERSHIP_OUTCOME_UNCONFIRMED"});}
 };
}
module.exports={candidateRestrictedHttp,configuredInvitation,configuredMembership};

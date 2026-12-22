"use strict";
const {z}=require("zod");
const {verifyTenantToken}=require("../../middleware/tenant-authentication.js");
const {positiveBigintIdSchema,operationalRoleSchema}=require("./account-contracts.cjs");
const {issueTenantInvitation}=require("./tenant-invitation-issue.cjs");
const {renewExpiredInvitation}=require("./tenant-onboarding-renewal.cjs");
const {enabled}=require("../../config/invitation-integration-executor.cjs");
const deliveryStates=["not_queued","queued","claimed","simulated_delivered","blocked","unconfirmed"];
const rowSchema=z.strictObject({invitationId:z.uuid(),email:z.string().max(254),employeeId:z.string().max(128),role:operationalRoleSchema,issuedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),status:z.enum(["pending","expired","revoked","accepted"]),deliveryStatus:z.enum(deliveryStates),deliveryQueuedAt:z.iso.datetime().nullable(),deliveryClaimedAt:z.iso.datetime().nullable(),deliveryFinishedAt:z.iso.datetime().nullable(),supersededAt:z.iso.datetime().nullable(),renewedFromId:z.uuid().nullable(),renewalEligible:z.boolean()}).refine(r=>{
 if(r.supersededAt!==null&&(r.status!=="expired"||r.renewalEligible)||r.renewalEligible&&r.status!=="expired")return false;
 const queued=r.deliveryQueuedAt!==null,claimed=r.deliveryClaimedAt!==null,finished=r.deliveryFinishedAt!==null;
 if(r.deliveryStatus==="not_queued")return !queued&&!claimed&&!finished;
 if(r.deliveryStatus==="queued")return queued&&!claimed&&!finished;
 if(r.deliveryStatus==="claimed")return queued&&claimed&&!finished;
 return queued&&claimed&&finished;
});
const resultSchema=z.union([
 z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_INVITATION_INPUT","ONBOARDING_ACCESS_DENIED","INVITATION_CONFLICT","INVITATION_NOT_FOUND"])}),
 z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,rows:z.array(rowSchema).max(25),nextCursor:z.uuid().nullable()}),
 z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,invitationId:z.uuid(),status:z.literal("revoked")})
]);
const guardSchema=z.strictObject({effective:z.literal("fleet_master_invitation_executor"),login:z.literal("fleet_master_invitation_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
async function manage(pool,token,action,id,after){
 const authenticate=()=>verifyTenantToken(token,process.env.JWT_SECRET);
 const access=authenticate();
 if(!access)return {ok:false,code:"ONBOARDING_ACCESS_DENIED"};
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const g=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(g.rows.length!==1||!guardSchema.safeParse(g.rows[0]).success){destroy=true;throw Error("Restricted executor required");}
  const q=await client.query("SELECT fmr_onboarding.manage($1::uuid,$2::integer,$3::bigint,$4::text,$5::uuid,$6::uuid) AS result",[access.identity.sid,access.identity.userId,access.organizationId,action,id,after]);
  if(q.rows.length!==1)throw Error("Unexpected invitation response");
  const result=resultSchema.parse(q.rows[0].result);
  if(result.ok&&(result.organizationId!==access.organizationId||(action==="revoke"?result.invitationId!==id:!Array.isArray(result.rows))))throw Error("Invitation scope mismatch");
  if(result.ok&&action==="list"){
   let previous=after??"";
   for(const row of result.rows){if(row.invitationId<=previous)throw Error("Invitation cursor mismatch");previous=row.invitationId;}
   if(result.nextCursor!==null&&(result.rows.length!==25||result.nextCursor!==previous))throw Error("Invitation cursor mismatch");
  }
  if(!result.ok||!authenticate()){
   if((await client.query("ROLLBACK")).command!=="ROLLBACK")throw Error("Rollback unconfirmed");
   return result.ok?{ok:false,code:"ONBOARDING_ACCESS_DENIED"}:result;
  }
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Commit unconfirmed");
  return result;
 }catch(e){if(committing)destroy=true;else try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}throw e;}
 finally{client.release(destroy);}
}
const codes={INVALID_INVITATION_INPUT:400,ONBOARDING_ACCESS_DENIED:403,INVITATION_CONFLICT:409,INVITATION_NOT_FOUND:404,CREDENTIAL_RENEWAL_DENIED:409};
function invitationHttp(action){
 return async(req,res)=>{
  const pool=req.app.locals.invitationExecutor;
  if(!pool||!enabled(process.env)||!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress))return res.status(404).json({success:false,code:"NOT_FOUND"});
  const renewalEnabled=process.env.ONB08_RENEWAL_INTEGRATION==="true"&&Boolean(req.app.locals.invitationRenewalDelivery);
  if(action==="renew"&&!renewalEnabled)return res.status(404).json({success:false,code:"NOT_FOUND"});
  const token=req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  if(!token)return res.status(403).json({success:false,code:"ONBOARDING_ACCESS_DENIED"});
  const after=req.query.after??null,id=req.params.invitationId??null;
  if(Object.keys(req.query).some(k=>action!=="list"||k!=="after")||(after!==null&&!z.uuid().safeParse(after).success)||(["revoke","renew"].includes(action)&&(!z.uuid().safeParse(id).success||!req.is("application/json")||!req.body||Array.isArray(req.body)||typeof req.body!=="object"||Object.keys(req.body).length!==0))||(action==="issue"&&!req.is("application/json")))return res.status(400).json({success:false,code:"INVALID_INVITATION_INPUT"});
  try{
   const result=action==="issue"?await issueTenantInvitation(pool,process.env.JWT_SECRET,token,req.body):action==="renew"?await renewExpiredInvitation(pool,process.env.JWT_SECRET,token,id,req.app.locals.invitationRenewalDelivery):await manage(pool,token,action,id,after);
   if(!result.ok)return res.status(codes[result.code]??500).json({success:false,code:result.code});
   // CI-only record creation. Do not send, persist or expose the plaintext secret.
   if(action==="issue"){const {secret:discarded,...record}=result;return res.status(201).json({success:true,invitation:record});}
   if(action==="renew"){if(result.deliveryStatus!=="queued"||Object.hasOwn(result,"secret"))throw Error("Unsafe renewal response");return res.status(201).json({success:true,invitation:result});}
   return res.json({success:true,invitation:action==="list"?{...result,renewalEnabled}:result});
  }catch{return res.status(503).json({success:false,code:"INVITATION_OUTCOME_UNCONFIRMED"});}
 };
}
module.exports={invitationHttp};

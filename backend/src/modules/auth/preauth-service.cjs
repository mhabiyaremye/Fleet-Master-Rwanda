"use strict";
// Disposable trusted adapter only. No HTTP mounting, business session or assertion verification.
const {createHash,randomBytes,randomUUID}=require("node:crypto");
const bcrypt=require("bcryptjs");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {isCandidatePasswordHash,verifyCandidatePassword}=require("./password-recovery.cjs");
const {admissionIntegrationAllowed,createAdmission,trustedDirectSourceIp}=require("./shared-auth-admission.mts");
const {generateSessionCredential,isSessionCredential,digestSessionCredential}=require("./session-credential.js");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2C2_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const digest=(purpose,value)=>createHash("sha256").update("fmr-preauth-v1:"+purpose+"\0","ascii").update(value,"ascii").digest();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const generation=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const orgId=v=>typeof v==="string"&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const hashFormat=v=>typeof v==="string"&&/^\$2[aby]\$(10|11|12)\$[./A-Za-z0-9]{53}$/.test(v);
const unavailable=()=>Object.freeze({status:503});
const denied=()=>Object.freeze({status:401});
const credentialId=v=>Buffer.isBuffer(v)&&v.length>=16&&v.length<=256;
// Fixed synthetic dummy hash generated once by the trusted service, not per attempt.
// Both missing and malformed stored credentials receive comparable bcrypt work.
async function createPreauthService({issuerPool,claimPool,admissionPool,admissionKey}){
 if(!enabled()||!issuerPool||typeof issuerPool.connect!=="function"||!claimPool||typeof claimPool.connect!=="function"||!admissionPool||!Buffer.isBuffer(admissionKey)||admissionKey.length!==32)throw Error("Disposable preauth only");
 const acquire=createAdmission({pool:admissionPool,key:admissionKey});
 const dummy=await bcrypt.hash(randomBytes(32).toString("base64url"),10);
 async function execute(sql,args,claim=false){
  let c,begun=false,destroy=false;
  try{
   if(!enabled())throw Error("Disposable preauth only");
   c=await (claim?claimPool:issuerPool).connect();
   await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
   await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
   const {rows:[b]}=await c.query(`SELECT current_database() db,current_user effective,session_user login,
   rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) inherited,
   EXISTS(SELECT 1 FROM (VALUES ('public.users'),('public.user_sessions'),('public.organization_memberships'),('public.organizations'),('fmr_mfa.preauth_capacity'),('fmr_mfa.preauth_operation'),('fmr_mfa.credential'),('fmr_mfa.security_generation'),('fmr_mfa.step_up'),('fmr_mfa.sensitive_event'),('fmr_mfa.enrollment_bootstrap'),('fmr_mfa.enrollment_grant_use'),('fmr_mfa.enrollment_outcome')) protected(rel)
   WHERE has_table_privilege(current_user,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,rel,'SELECT,INSERT,UPDATE,REFERENCES')) protected_access,
   has_schema_privilege(current_user,'public','CREATE') public_create,
   has_schema_privilege(current_user,'fmr_mfa','CREATE') mfa_create,
   has_database_privilege(current_user,current_database(),'CREATE') database_create,
   has_function_privilege(current_user,'fmr_mfa.claim_preauth(uuid,bytea,bytea)','EXECUTE') claim_access,
   has_function_privilege(current_user,'fmr_mfa.preauth_claim_identity(uuid,bytea)','EXECUTE') identity_access,
   has_function_privilege(current_user,'fmr_mfa.issue_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz)','EXECUTE') issue_access,
   has_function_privilege(current_user,'fmr_mfa.preauth_password_snapshot(text)','EXECUTE') snapshot_access,
   has_function_privilege(current_user,'fmr_mfa.preauth_password_matches(integer,text)','EXECUTE') helper_access,
   has_function_privilege(current_user,'fmr_mfa.issue_enrollment_bootstrap(bytea,uuid,bytea)','EXECUTE') enrollment_access
   FROM pg_roles WHERE rolname=current_user`);
   if(!b||b.db!=="fleet_master_assignment_test"||b.effective!==(claim?"fleet_master_preauth_claim_ci":"fleet_master_preauth_issuer_ci")||b.login!==b.effective||
   ["rolsuper","rolbypassrls","rolcreaterole","rolcreatedb","rolreplication","rolinherit","inherited","protected_access","public_create","mfa_create","database_create","helper_access","enrollment_access"].some(k=>b[k]!==false)||b.claim_access!==claim||b.identity_access!==claim||b.issue_access===claim||b.snapshot_access===claim||b.issue_access!==!claim||b.snapshot_access!==!claim)throw Error("Preauth capability boundary");
   const result=await c.query(sql,args);
   if(!Array.isArray(result.rows)||result.rows.length>1)throw Error("Invalid preauth cardinality");
   const committed=await c.query("COMMIT");begun=false;
   if(committed.command!=="COMMIT")throw Error("Preauth commit unconfirmed");
   return result.rows[0]??null;
  }catch{destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}throw Error("Preauth unavailable");}
  finally{if(c)c.release(destroy);}
 }
 async function begin(input,req,priorSession=null){
  if(!enabled()||!input)return denied();
  const candidate=candidateEnabled();
  // Optional prior context is a separate trusted internal argument, not body
  // identity. It is validated and bound durably during issuance.
  if(priorSession!==null&&(process.env.RUN_ADM06D2C4_INTEGRATION!=="1"||
   typeof priorSession!=="object"||Array.isArray(priorSession)||
   Object.keys(priorSession).length!==2||!Object.hasOwn(priorSession,"credential")||!Object.hasOwn(priorSession,"version")||
   !isSessionCredential(priorSession.credential)||typeof priorSession.version!=="string"||!uuid.test(priorSession.version)))return denied();
  const prior=priorSession===null?null:[digestSessionCredential(priorSession.credential),priorSession.version];
  const rawEmail=input.email,password=input.password,organizationId=input.organizationId;
  if(typeof rawEmail!=="string"||Buffer.byteLength(rawEmail,"utf8")>254||
    typeof password!=="string"||Buffer.byteLength(password,"utf8")<1||Buffer.byteLength(password,"utf8")>(candidate?1024:72)||
    !orgId(organizationId))return denied();
  const email=rawEmail.trim().toLowerCase();
  if(!/^[^\s@\x00-\x1f\x7f]+@example\.invalid$/.test(email))return denied();
  const ip=trustedDirectSourceIp(req);if(!ip)return unavailable();
  const admission=await acquire({operation:"login",email,sourceIp:ip});
  if(admission.status!==200)return Object.freeze({...admission});
  let result=denied();
  try{
   const row=await execute("SELECT * FROM fmr_mfa.preauth_password_snapshot($1)",[email]);
   const valid=!!row&&Number.isSafeInteger(row.user_id)&&row.user_id>0&&row.user_id<=2147483647&&generation(row.account_generation)&&(candidate?isCandidatePasswordHash(row.password_hash):hashFormat(row.password_hash))&&typeof row.snapshot_at==="string"&&Number.isFinite(Date.parse(row.snapshot_at));
   const match=candidate?await verifyCandidatePassword(password,valid?row.password_hash:null):await bcrypt.compare(password,valid?row.password_hash:dummy);
   if(valid&&match){
    const token=generateSessionCredential(),challenge=generateSessionCredential(),operationId=randomUUID();
    const issueArgs=[row.user_id,organizationId,row.account_generation,row.password_hash,operationId,digest("token",token),digest("challenge",challenge),row.snapshot_at];
    const issued=prior===null?await execute("SELECT * FROM fmr_mfa.issue_preauth($1,$2,$3,$4,$5,$6,$7,$8)",issueArgs):
     await execute("SELECT * FROM fmr_mfa.issue_rotation_preauth($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[...issueArgs,...prior]);
    if(issued){
     if(!credentialId(issued.credential_id))throw Error("Invalid credential snapshot");
     result=Object.freeze({status:200,preauthCredential:token,operationId,publicKey:Object.freeze({challenge,rpId:"localhost",timeout:120000,userVerification:"required",allowCredentials:[{type:"public-key",id:issued.credential_id.toString("base64url")} ]})});
    }
   }
  }catch{result=unavailable();}
  // No challenge delivered if admission release is uncertain. Never retry issuance.
  try{await admission.release();}catch{return unavailable();}
  return result;
 }
 // Internal callback boundary: claim and admission lease remain scoped to the
 // trusted verifier's work. No caller-facing HTTP response or session is created.
 // Future D.2C.3 must provide the actual trusted verifier; C2 tests use inert witnesses.
 async function withClaim(input,req,work){
  if(!enabled()||typeof work!=="function")return denied();
  const ip=trustedDirectSourceIp(req);if(!ip)return unavailable();
  const operationId=input?.operationId,credential=input?.preauthCredential;
  const admission=await acquire({operation:"assertion",email:undefined,sourceIp:ip});
  if(admission.status!==200)return Object.freeze({...admission});
  let result=denied();
  try{
   if(typeof operationId!=="string"||!uuid.test(operationId)||!isSessionCredential(credential)){
    result=denied();
   }else{
    const tokenDigest=digest("token",credential);
    const identity=await execute("SELECT * FROM fmr_mfa.preauth_claim_identity($1,$2)",[operationId,tokenDigest],true);
    if(!identity||typeof identity.email!=="string"||!/^[^\s@\x00-\x1f\x7f]+@example\.invalid$/.test(identity.email)){
     result=denied();
    }else{
     if(typeof admission.chargeAccount!=="function")throw Error("Missing assertion admission capability");
     const charge=await admission.chargeAccount(identity.email);
     if(charge.status!==200){result=Object.freeze({...charge});}
     else{
   const fence=generateSessionCredential();
   const row=await execute("SELECT * FROM fmr_mfa.claim_preauth($1,$2,$3)",[operationId,tokenDigest,digest("claim",fence)],true);
   if(row){
    if(!Buffer.isBuffer(row.challenge_digest)||row.challenge_digest.length!==32||
     !credentialId(row.credential_id)||!Buffer.isBuffer(row.public_key)||row.public_key.length<64||row.public_key.length>256||
     !generation(row.sign_count)||BigInt(row.sign_count)>4294967295n)throw Error("Invalid claim snapshot");
    // No proof result is returned as authorization. The lease covers all callback work.
    await work(Object.freeze({operationId,claimFence:fence,challengeDigest:row.challenge_digest,credentialId:row.credential_id,publicKey:row.public_key,signCount:row.sign_count}));
    result=Object.freeze({status:204});
   }
     }
    }
   }
  }catch{result=unavailable();}
  try{await admission.release();}catch{return unavailable();}
  return result;
 }
 return Object.freeze({begin,withClaim});
}
module.exports={createPreauthService};

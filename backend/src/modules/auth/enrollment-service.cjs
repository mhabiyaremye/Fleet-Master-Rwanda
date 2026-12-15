"use strict";
// Disposable orchestration only. Never mount in the live application.
const {createHash}=require("node:crypto");
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const {registrationOptions,verifyEnrollment}=require("./enrollment-registration.cjs");
const {isSessionCredential,digestSessionCredential}=require("./session-credential.js");
const {VERSION}=require("./opaque-request-boundary.js");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2B2_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const sha=x=>createHash("sha256").update(x).digest();
const validBinding=(digest,version)=>Buffer.isBuffer(digest)&&digest.length===32&&typeof version==="string"&&VERSION.test(version);
async function execute(pool,sql,args){
 let c,begun=false,destroy=false,commitAttempted=false;
 try{
  if(!enabled())throw Error("Disposable enrollment only");
  c=await pool.connect();
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  const {rows:[b]}=await c.query(`SELECT current_database() db,current_user effective,session_user login,
  rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) inherited,
  has_any_column_privilege(current_user,'fmr_mfa.enrollment_bootstrap','SELECT,INSERT,UPDATE,REFERENCES') bootstrap_access,
  has_any_column_privilege(current_user,'fmr_mfa.credential','SELECT,INSERT,UPDATE,REFERENCES') credential_access,
  has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE,REFERENCES') user_access,
  has_any_column_privilege(current_user,'public.user_sessions','SELECT,INSERT,UPDATE,REFERENCES') session_access,
  has_any_column_privilege(current_user,'public.organization_memberships','SELECT,INSERT,UPDATE,REFERENCES') membership_access,
  EXISTS(SELECT 1 FROM (VALUES ('fmr_mfa.enrollment_bootstrap'),('fmr_mfa.enrollment_grant_use'),('fmr_mfa.enrollment_outcome'),('fmr_mfa.security_generation'),('fmr_mfa.credential'),('fmr_mfa.step_up'),('fmr_mfa.sensitive_event'),('public.users'),('public.user_sessions'),('public.organization_memberships'),('public.organizations')) AS protected(rel)
   WHERE has_table_privilege(current_user,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(current_user,rel,'SELECT,INSERT,UPDATE,REFERENCES')) protected_access,
  has_function_privilege(current_user,'fmr_mfa.expire_enrollment_fixture(integer,boolean)','EXECUTE') clock_access,
  has_schema_privilege(current_user,'public','CREATE') public_create,
  has_database_privilege(current_user,current_database(),'CREATE') database_create,
  (has_function_privilege(current_user,'fmr_mfa.issue_enrollment_bootstrap(bytea,uuid,bytea)','EXECUTE') OR has_function_privilege(current_user,'fmr_mfa.cleanup_expired_enrollment(bytea,uuid,bytea)','EXECUTE')) issuer,
  has_schema_privilege(current_user,'fmr_mfa','CREATE') schema_create
  FROM pg_roles WHERE rolname=current_user`);
  if(!b||b.db!=="fleet_master_assignment_test"||b.effective!=="fleet_master_enrollment_ci"||b.login!==b.effective||
  ["rolsuper","rolbypassrls","rolcreaterole","rolcreatedb","rolreplication","rolinherit","inherited","bootstrap_access","credential_access","user_access","session_access","membership_access","issuer","schema_create","protected_access","clock_access","public_create","database_create"].some(k=>b[k]!==false))throw Error("Enrollment capability boundary");
  const {rows}=await c.query(sql,args);
  if(rows.length!==1||typeof rows[0].ok!=="boolean")throw Error("Invalid enrollment result");
  commitAttempted=true;
  const result=await c.query("COMMIT");begun=false;
  if(result.command!=="COMMIT")throw Error("Unconfirmed enrollment commit");
  return rows[0].ok;
 }catch{destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}const error=Error("Enrollment outcome unavailable or uncertain");error.commitAttempted=commitAttempted;throw error;}
 finally{if(c)c.release(destroy);}
}
function createEnrollmentService({pool,origin}){
 if(!enabled()||!pool||typeof pool.connect!=="function"||typeof origin!=="string"||!/^https:\/\/localhost:[1-9]\d{0,4}$/.test(origin))throw Error("Disposable enrollment only");
 // The synthetic label and handle are derived from the session digest, not
 // supplied by the browser. Persistent account handles are a later policy.
 async function begin({digest,version,grant}){
  if(!enabled()||!validBinding(digest,version)||!isSessionCredential(grant))return null;
  const userHandle=sha(Buffer.concat([Buffer.from("fmr-disposable-enrollment:"),digest]));
  const candidate=await registrationOptions({userHandle,userName:userHandle.toString("hex")+"@example.invalid",origin});
  const ok=await execute(pool,"SELECT fmr_mfa.begin_enrollment($1,$2,$3,$4,$5) AS ok",
   [digest,version,digestSessionCredential(grant),candidate.challengeId,candidate.challengeDigest]);
  return ok?{challengeId:candidate.challengeId,publicKey:candidate.options}:null;
 }
 async function finish({digest,version,challengeId,response}){
  if(!enabled()||!validBinding(digest,version)||typeof challengeId!=="string"||!VERSION.test(challengeId))return false;
  // The digest is computed from the submitted canonical client challenge.
  // It is NOT authorization: finish_enrollment compares it to the stored
  // authoritative challenge under locks before any credential insertion.
  let challengeDigest;
  try{
   const s=response?.response?.clientDataJSON;
   if(typeof s!=="string"||s.length>2731||!/^[A-Za-z0-9_-]+$/.test(s))return false;
   const raw=Buffer.from(s,"base64url");
   if(raw.length>2048||raw.toString("base64url")!==s)return false;
   const client=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
   if(!isSessionCredential(client.challenge))return false;
   challengeDigest=digestSessionCredential(client.challenge);
  }catch{return false;}
  const proof=await verifyEnrollment({response,expectedChallengeDigest:challengeDigest,origin});
  if(!proof){console.log("ADM06D2B2_VERIFIER_REJECTED");return false;}
  console.log("ADM06D2B2_VERIFIER_ACCEPTED");
  try{
  const ok=await execute(pool,"SELECT fmr_mfa.finish_enrollment($1,$2,$3,$4,$5,$6,$7) AS ok",
   [digest,version,challengeId,challengeDigest,proof.credentialId,proof.spki,proof.counter]);
  console.log(ok?"ADM06D2B2_FINALIZATION_ACCEPTED":"ADM06D2B2_FINALIZATION_DENIED");return ok;
   }catch(e){
    console.log("ADM06D2B2_FINALIZATION_UNCERTAIN");
    // Only an attempted COMMIT can trigger one read-only reconciliation.
    // Never repeat the mutation, and never infer rollback from a missing receipt.
    if(e.commitAttempted===true){
     try{
      const confirmed=await execute(pool,"SELECT fmr_mfa.reconcile_enrollment($1,$2,$3,$4,$5,$6,$7) AS ok",
       [digest,version,challengeId,challengeDigest,proof.credentialId,proof.spki,proof.counter]);
      if(confirmed){console.log("ADM06D2B2_COMMIT_RECEIPT_CONFIRMED");return true;}
     }catch{}
    }
    console.log("ADM06D2B2_COMMIT_OUTCOME_UNRESOLVED");
    throw e;
   }
 }
 return Object.freeze({begin,finish});
}
module.exports={createEnrollmentService};

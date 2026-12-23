"use strict";
// Internal disposable composition only: no application HTTP route or business
// consumer. The service owns the real verifier; callers cannot submit evidence.
const {createHash,randomUUID}=require("node:crypto");
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const {createPreauthService}=require("./preauth-service.cjs");
const {createAssertionVerifier}=require("./assertion-verification.cjs");
const {runAtomicTransaction}=require("./atomic-session-transaction.cjs");
const {generateSessionCredential,digestSessionCredential}=require("./session-credential.js");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2C2_INTEGRATION==="1"&&process.env.RUN_ADM06D2C3_INTEGRATION==="1"&&process.env.RUN_ADM06D2C4_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const unavailable=()=>Object.freeze({status:503});
const denied=()=>Object.freeze({status:401});
const signature="(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea)";
const placeholders="($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
async function assertCapability(c,read){
 const role=read?"fleet_master_preauth_recon_ci":"fleet_master_preauth_final_ci";
 const expected="fmr_mfa."+(read?"reconcile_preauth":"finalize_preauth")+signature;
 const forbidden="fmr_mfa."+(read?"finalize_preauth":"reconcile_preauth")+signature;
 const {rows}=await c.query(
 "SELECT current_database() db,current_user effective,session_user login,rolsuper,rolbypassrls,rolinherit,rolcreaterole,rolcreatedb,rolreplication,"+
 "EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) inherited,"+
 "has_schema_privilege(current_user,'public','CREATE') public_create,has_schema_privilege(current_user,'fmr_mfa','CREATE') mfa_create,"+
 "has_database_privilege(current_user,current_database(),'CREATE') database_create,"+
 "has_function_privilege(current_user,$1,'EXECUTE') allowed,has_function_privilege(current_user,$2,'EXECUTE') forbidden,"+
 "EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='fmr_mfa' AND p.oid<>to_regprocedure($1) AND has_function_privilege(current_user,p.oid,'EXECUTE')) unexpected_execute,"+
 "EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','fmr_mfa') AND c.relkind IN('r','p','v','m','f') AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) direct_access "+
 "FROM pg_roles WHERE rolname=current_user",[expected,forbidden]);
 const b=rows[0];
 if(!enabled()||rows.length!==1||b.db!=="fleet_master_assignment_test"||b.effective!==role||b.login!==role||b.allowed!==true||
 ["rolsuper","rolbypassrls","rolinherit","rolcreaterole","rolcreatedb","rolreplication","inherited","public_create","mfa_create","database_create","forbidden","unexpected_execute","direct_access"].some(k=>b[k]!==false))throw Error("Completion capability rejected");
}
async function reconcileOnce(pool,args){
 let c,begun=false,destroy=false;
 try{
  if(!enabled())return false;
  c=await pool.connect();
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");begun=true;
  await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  await assertCapability(c,true);
  const {rows}=await c.query("SELECT fmr_mfa.reconcile_preauth"+placeholders+" AS confirmed",args);
  const commit=await c.query("COMMIT");begun=false;
  return enabled()&&commit.command==="COMMIT"&&rows.length===1&&rows[0].confirmed===true;
 }catch{
  destroy=true;if(c&&begun)try{await c.query("ROLLBACK");}catch{}
  return false;
 }finally{if(c)c.release(destroy);}
}
async function createPrivilegedSessionService({origin,issuerPool,claimPool,admissionPool,admissionKey,finalizerPool,reconciliationPool}){
 if(!enabled()||!finalizerPool||!reconciliationPool||finalizerPool===reconciliationPool)throw Error("Disposable completion only");
 const preauth=await createPreauthService({issuerPool,claimPool,admissionPool,admissionKey});
 const verify=createAssertionVerifier({origin});
 async function finish(attempt,response,req){
  if(!enabled())return denied();
  let completed=null,failure=null;
  try{
   const outcome=await preauth.withClaim(attempt,req,async snapshot=>{
    // Keep the exact server-derived claim and key bound to the verified response.
    const evidence=await verify(snapshot,response);
    if(!evidence){failure=denied();return;}
    const credential=generateSessionCredential(),sid=randomUUID(),version=randomUUID();
    const fence=createHash("sha256").update("fmr-preauth-v1:claim\0","ascii").update(snapshot.claimFence,"ascii").digest();
    const args=[snapshot.operationId,fence,Buffer.from(snapshot.challengeDigest),Buffer.from(snapshot.credentialId),
     createHash("sha256").update(snapshot.publicKey).digest(),snapshot.signCount,evidence.newCounter,sid,version,digestSessionCredential(credential)];
    const result=await runAtomicTransaction(finalizerPool,async c=>{
     await assertCapability(c,false);
     const {rows}=await c.query("SELECT fmr_mfa.finalize_preauth"+placeholders+" AS accepted",args);
     if(rows.length!==1||typeof rows[0].accepted!=="boolean")throw Error("Invalid completion outcome");
     return rows[0].accepted;
    },{reportUncertain:true});
    if(result.status==="committed"&&result.value===true){
     completed=Object.freeze({status:200,credential,sid,version,outcome:"committed"});
    }else if(result.status==="uncertain"){
     // Never retry a mutation. Only the original in-memory token can be delivered.
     if(await reconcileOnce(reconciliationPool,args))completed=Object.freeze({status:200,credential,sid,version,outcome:"reconciled"});
     else failure=unavailable();
    }else failure=result.status==="committed"?denied():unavailable();
   });
   // Admission release must also be acknowledged. Otherwise discard the token.
   if(outcome.status!==204)return Object.freeze({...outcome});
   if(!enabled())return unavailable();
   return completed??failure??denied();
  }catch{return unavailable();}
 }
 return Object.freeze({begin:preauth.begin,finish});
}
module.exports={createPrivilegedSessionService};

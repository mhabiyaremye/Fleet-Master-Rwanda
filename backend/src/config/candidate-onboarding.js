"use strict";
// Candidate only: existing independently restricted onboarding executors.
// No general runtime role or hosted credentials are created here.
const {candidateEnabled}=require("./privileged-mfa-candidate.js");
const {createRequestBoundary,forbidden,unavailable}=require("../modules/auth/opaque-request-boundary.js");
const routines=Object.freeze({
 fleet_master_invite_register_executor:["fmr_onboarding.register_new(uuid,text,text,text,text)"],
 fleet_master_email_challenge_consumer:["fmr_onboarding.consume_email_challenge(uuid,text)"],
 fleet_master_email_challenge_issuer:["fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text)","fmr_onboarding.renew_email_challenge(bigint,uuid,uuid,text)"],
 fleet_master_c5_invitation_ci:["fmr_onboarding.c5_issue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text)","fmr_onboarding.c5_enqueue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text)"],
 fleet_master_c5_membership_ci:["fmr_membership.c5_decide(uuid,uuid,bytea,integer,bigint,bigint,bigint,text,text)"]
});
function candidateOnboardingPool(req,res,kind){
 try{
  if(!candidateEnabled())return unavailable(res),null;
  const pool=req.app.locals.c5Onboarding?.[kind],origin=req.app.locals.c5OpaqueAuth?.expectedOrigin;
  if(!pool||typeof pool.connect!=="function"||typeof origin!=="string")return unavailable(res),null;
  if(req.socket.remoteAddress!=="127.0.0.1")return forbidden(res),null;
  if(!createRequestBoundary(origin)(req,res,req.method!=="GET"))return null;
  // Public claim endpoints must not accept an existing application session,
  // session proof, or bearer credentials; no session rotation/adoption here.
  if(req.headers.cookie!==undefined||req.headers["x-fmr-session-version"]!==undefined||req.headers["x-fmr-csrf"]!==undefined)return forbidden(res),null;
  return pool;
 }catch{return unavailable(res),null;}
}
function mountCandidateOnboarding(app){
 if(!candidateEnabled())throw Error("Disposable onboarding candidate only");
 app.use("/api/tenant/onboarding/registration",require("../modules/accounts/tenant-invitation-register-http.cjs"));
 app.use("/api/tenant/onboarding/verification",require("../modules/accounts/tenant-email-verification-http.cjs"));
}
async function assertCandidateOnboardingExecutor(client,role){
 if(!candidateEnabled()||!Object.hasOwn(routines,role))throw Error("Disposable onboarding executor only");
 const required=routines[role];
 const {rows}=await client.query(`SELECT current_database() AS db,
  current_user AS effective, session_user AS login,
  EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=current_user AND (NOT r.rolcanlogin OR r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid))) AS unsafe_role,
  NOT EXISTS(SELECT 1 FROM unnest($1::text[]) s WHERE NOT COALESCE(has_function_privilege(current_user,to_regprocedure(s),'EXECUTE'),false)) AS allowed,
  EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN('fmr_onboarding','fmr_membership','fmr_mfa','fmr_auth_admission')
    AND NOT p.oid=ANY(ARRAY(SELECT to_regprocedure(s)::oid FROM unnest($1::text[]) s))
    AND has_function_privilege(current_user,p.oid,'EXECUTE')) AS unexpected_execute,
  EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN('public','fmr_onboarding','fmr_membership','fmr_mfa','fmr_auth_admission')
    AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE')
    WHEN c.relkind IN('r','p','v','m','f') THEN has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    ELSE false END) AS direct_data,
  EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('public','fmr_onboarding','fmr_membership','fmr_mfa','fmr_auth_admission')
    AND has_schema_privilege(current_user,n.oid,'CREATE')) AS schema_create,
  has_database_privilege(current_user,current_database(),'CREATE') AS database_create`,[required]);
 const r=rows[0];
 if(rows.length!==1||r.db!=="fleet_master_assignment_test"||r.effective!==role||r.login!==role||r.allowed!==true||
    ["unsafe_role","unexpected_execute","direct_data","schema_create","database_create"].some(k=>r[k]!==false))throw Error("Candidate onboarding privilege boundary rejected");
}
module.exports={candidateOnboardingPool,mountCandidateOnboarding,assertCandidateOnboardingExecutor};

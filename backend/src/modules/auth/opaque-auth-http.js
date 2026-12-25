"use strict";
const { candidateEnabled } = require("../../config/privileged-mfa-candidate.js");
const { createHmac, timingSafeEqual } = require("node:crypto");
const { isSessionCredential } = require("./session-credential.js");
const { Router } = require("express");
const { SESSION_COOKIE_NAME, MAX_SESSION_AGE_SECONDS, readSessionCookie, serializeSessionCookie, clearSessionCookie } = require("./session-cookie.js");
const { isCanonicalHttpsOrigin, deriveCsrfToken, verifyCsrfToken } = require("./session-csrf.js");
const { issueOpaqueSession, readOpaqueSession, revokeOpaqueSession, isOpaqueCredentialStale } = require("./opaque-session.repository.js");
const { validOrganizationId } = require("../../middleware/organization-context.js");

const { VERSION, fail, invalidSession, forbidden, changed, unavailable, createRequestBoundary } = require("./opaque-request-boundary.js");

function createOpaqueAuthHandlers({pool,mode,expectedOrigin,csrfKey,verifyLogin,privilegedService,repository={issueOpaqueSession,readOpaqueSession,revokeOpaqueSession,isOpaqueCredentialStale}}={}) {
  if (!pool || !["legacy","tenant"].includes(mode) || !isCanonicalHttpsOrigin(expectedOrigin) ||
      !Buffer.isBuffer(csrfKey) || csrfKey.length!==32 || typeof verifyLogin!=="function") {
    throw new TypeError("Invalid opaque authentication configuration");
  }
  const key=Buffer.from(csrfKey);
  const boundary=createRequestBoundary(expectedOrigin);
  function body(session,credential) {
    const profile={firstname:session.firstname??null,lastname:session.lastname??null,role:session.role};
    if(mode==="tenant") Object.assign(profile,{organizationId:session.organizationId,membershipId:session.membershipId,employeeId:session.employeeId});
    return {success:true,profile,sessionVersion:session.sessionVersion,csrfToken:deriveCsrfToken(credential,key),
      expiresAt:session.expiresAt,lastActivityAt:session.lastActivityAt};
  }
  async function login(req,res) {
    if(!boundary(req,res,true))return;
    const input=req.body;
    if(!input||typeof input.email!=="string"||typeof input.password!=="string"||
       Buffer.byteLength(input.email,"utf8")>1024||Buffer.byteLength(input.password,"utf8")>1024||
       !input.email||!input.password||
       (mode==="tenant"?!validOrganizationId(input.organizationId):input.organizationId!==undefined)){
      return fail(res,400,"INVALID_LOGIN_INPUT","Invalid login credentials.");
    }
    const previous=readSessionCookie(req.headers.cookie);
    if(!previous && typeof req.headers.cookie==="string" &&
       req.headers.cookie.split(";").some(p=>p.split("=")[0].trim()===SESSION_COOKIE_NAME))return forbidden(res);
    let previousVersion=null;
    if(previous){
      previousVersion=req.headers["x-fmr-session-version"];
      if(typeof previousVersion!=="string"||!VERSION.test(previousVersion))return changed(res);
      if(!verifyCsrfToken(req.headers["x-fmr-csrf"],previous,key))return forbidden(res);
    }
    try {
      const candidate=candidateEnabled();
      if(candidate && mode!=="tenant")return fail(res,401,"INVALID_CREDENTIALS","Invalid email or password.");
      // Dependency must implement admission, password validation and MFA before activation.
      const verified=await verifyLogin({email:input.email,password:input.password,organizationId:mode==="tenant"?input.organizationId:null},req);
      if(!verified?.user){
        if(verified?.status===429 && Number.isSafeInteger(verified.retryAfter) && verified.retryAfter>0){
          res.set("Retry-After",String(verified.retryAfter));
          return fail(res,429,"AUTH_THROTTLED","Try again later.");
        }
        if(verified?.status===503)return unavailable(res);
        if(verified?.status===400)return fail(res,400,"INVALID_LOGIN_INPUT","Invalid login credentials.");
        return fail(res,401,"INVALID_CREDENTIALS","Invalid email or password.");
      }
      const issued=await repository.issueOpaqueSession(pool,{mode,verifiedUserId:verified.user.id,
        verifiedPasswordHash:verified.user.password,organizationId:mode==="tenant"?input.organizationId:null,
        previousCredential:previous,previousVersion});
      if(!issued)return fail(res,401,"INVALID_CREDENTIALS","Invalid email or password.");
      if(issued.conflict===true)return changed(res);
      if(candidate && issued.session?.role!=="Driver")return fail(res,401,"INVALID_CREDENTIALS","Invalid email or password.");
      const payload=body(issued.session,issued.credential);
      const remaining=Math.min(MAX_SESSION_AGE_SECONDS,Math.floor((Date.parse(issued.session.expiresAt)-Date.now())/1000));
      res.set("Set-Cookie",serializeSessionCookie(issued.credential,remaining));
      return res.status(200).json(payload);
    } catch { return unavailable(res); }
  }
  async function me(req,res) {
    if(!boundary(req,res))return;
    const credential=readSessionCookie(req.headers.cookie);
    if(!credential)return invalidSession(res);
    try {
      if(candidateEnabled() && mode!=="tenant")return invalidSession(res);
      // Bootstrap is non-touching: polling must not keep idle tabs alive.
      const session=await repository.readOpaqueSession(pool,{mode,credential,touch:false});
      if(!session)return invalidSession(res);
      return res.status(200).json(body(session,credential));
    }catch{return unavailable(res);}
  }
  async function logout(req,res) {
    if(!boundary(req,res,true))return;
    const credential=readSessionCookie(req.headers.cookie);
    if(!credential)return invalidSession(res);
    const version=req.headers["x-fmr-session-version"];
    if(typeof version!=="string"||!VERSION.test(version))return changed(res);
    if(!verifyCsrfToken(req.headers["x-fmr-csrf"],credential,key))return forbidden(res);
    try {
      const revoked=await repository.revokeOpaqueSession(pool,{mode,credential,expectedVersion:version});
      if(!revoked)return changed(res);
      res.set("Set-Cookie",clearSessionCookie());
      return res.status(204).end();
    }catch{return fail(res,503,"LOGOUT_UNCONFIRMED","Unable to confirm sign out.");}
  }
  // Explicit same-origin POST for a browser that lost in-memory session proof.
  // No active session is mutated; never use this as a substitute for logout.
  async function clearStale(req,res) {
    if(!boundary(req,res,true))return;
    const credential=readSessionCookie(req.headers.cookie);
    if(!credential){
      if(typeof req.headers.cookie==="string" &&
         req.headers.cookie.split(";").some(p=>p.split("=")[0].trim()===SESSION_COOKIE_NAME))return forbidden(res);
      // No app cookie: no Set-Cookie, avoiding an unnecessary delayed clear.
      return res.status(204).end();
    }
    try {
      if(!await repository.isOpaqueCredentialStale(pool,{mode,credential}))return changed(res);
      res.set("Set-Cookie",clearSessionCookie());
      return res.status(204).end();
    }catch{return unavailable(res);}
  }
  // Both fresh and rotating attempts carry a server-authenticated envelope.
  // The C4 operation durably binds the rotation source; this additional HTTP
  // envelope prevents a valid challenge being completed in another cookie
  // context (including a fresh/no-cookie request).
  function hasSessionCookie(req){
    return typeof req.headers.cookie==="string" && req.headers.cookie.split(";").some(p=>p.split("=")[0].trim()===SESSION_COOKIE_NAME);
  }
  const privilegedRoles=new Set(["admin","Fleet Manager","Finance Manager"]);
  const exactKeys=(value,keys)=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
  async function sourceContext(req,res){
    const credential=readSessionCookie(req.headers.cookie);
    if(!credential){
      if(hasSessionCookie(req)){forbidden(res);return null;}
      if(req.headers["x-fmr-session-version"]!==undefined||req.headers["x-fmr-csrf"]!==undefined){changed(res);return null;}
      return {prior:null,session:null};
    }
    const version=req.headers["x-fmr-session-version"];
    if(typeof version!=="string"||!VERSION.test(version)){changed(res);return null;}
    if(!verifyCsrfToken(req.headers["x-fmr-csrf"],credential,key)){forbidden(res);return null;}
    const session=await repository.readOpaqueSession(pool,{mode,credential,touch:false});
    if(!session||session.sessionVersion!==version){changed(res);return null;}
    if(!privilegedRoles.has(session.role)){forbidden(res);return null;}
    return {prior:{credential,version},session};
  }
  function binding(operationId,preauthCredential,prior){
    if(typeof operationId!=="string"||!VERSION.test(operationId)||!isSessionCredential(preauthCredential))throw new TypeError("Invalid privileged attempt");
    // All variable-length fields are separately delimited and canonical.
    return createHmac("sha256",key).update("fmr:privileged-http-source:v1\0","ascii")
      .update(expectedOrigin).update("\0").update(operationId,"ascii").update("\0")
      .update(preauthCredential,"ascii").update("\0").update(prior?"rotation":"fresh","ascii").update("\0")
      .update(prior?.credential??"","ascii").update("\0").update(prior?.version??"","ascii").digest("base64url");
  }
  function matchBinding(input,prior){
    if(!isSessionCredential(input?.sourceBinding)||typeof input.operationId!=="string"||!VERSION.test(input.operationId)||!isSessionCredential(input.preauthCredential))return false;
    const expected=binding(input.operationId,input.preauthCredential,prior);
    return timingSafeEqual(Buffer.from(input.sourceBinding,"ascii"),Buffer.from(expected,"ascii"));
  }
  function deniedProof(res,result){
    if(result?.status===429 && Number.isSafeInteger(result.retryAfter) && result.retryAfter>0 && result.retryAfter<=300){
      res.set("Retry-After",String(result.retryAfter));
      return fail(res,429,"AUTH_THROTTLED","Try again later.");
    }
    if(result?.status===503)return unavailable(res);
    return fail(res,401,"INVALID_CREDENTIALS","Unable to sign in.");
  }
  async function beginPrivileged(req,res){
    if(!boundary(req,res,true))return;
    try{
      if(!candidateEnabled()||mode!=="tenant"||typeof privilegedService?.begin!=="function")return unavailable(res);
      const source=await sourceContext(req,res);if(!source)return;
      if(!exactKeys(req.body,["email","password","organizationId"]))return fail(res,400,"INVALID_LOGIN_INPUT","Invalid login credentials.");
      if(source.session&&source.session.organizationId!==req.body.organizationId)return forbidden(res);
      const attempt=await privilegedService.begin(req.body,req,source.prior);
      if(attempt?.status!==200)return deniedProof(res,attempt);
      return res.status(200).json({success:true,operationId:attempt.operationId,
        preauthCredential:attempt.preauthCredential,sourceBinding:binding(attempt.operationId,attempt.preauthCredential,source.prior),publicKey:attempt.publicKey});
    }catch{return unavailable(res);}
  }
  async function completePrivileged(req,res){
    if(!boundary(req,res,true))return;
    try{
      if(!candidateEnabled()||mode!=="tenant"||typeof privilegedService?.finish!=="function")return unavailable(res);
      const source=await sourceContext(req,res);if(!source)return;
      const input=req.body;
      if(!exactKeys(input,["operationId","preauthCredential","sourceBinding","response"])||!matchBinding(input,source.prior))return forbidden(res);
      const issued=await privilegedService.finish({operationId:input?.operationId,preauthCredential:input?.preauthCredential},input?.response,req);
      if(issued?.status!==200)return deniedProof(res,issued);
      // Never return the raw session credential as JSON. Re-observe the exact
      // committed, assured session through the ordinary runtime before delivery.
      const session=await repository.readOpaqueSession(pool,{mode,credential:issued.credential,touch:false});
      if(!session || session.sid!==issued.sid || session.sessionVersion!==issued.version ||
         !privilegedRoles.has(session.role))return unavailable(res);
      if(source.session){
        if(session.sid===source.session.sid||session.sessionVersion===source.session.sessionVersion||
           ["userId","organizationId","membershipId","role"].some(field=>session[field]!==source.session[field]))return unavailable(res);
        if(await repository.readOpaqueSession(pool,{mode,credential:source.prior.credential,touch:false}))return unavailable(res);
      }
      const remaining=Math.min(MAX_SESSION_AGE_SECONDS,Math.floor((Date.parse(session.expiresAt)-Date.now())/1000));
      const payload=body(session,issued.credential);
      res.set("Set-Cookie",serializeSessionCookie(issued.credential,remaining));
      return res.status(200).json(payload);
    }catch{return unavailable(res);}
  }
  return Object.freeze({login,me,logout,clearStale,beginPrivileged,completePrivileged});
}
// Deliberately unmounted until frontend, rotation, admission, MFA and deployment gates.
function createOpaqueAuthRouter(options) {
  const handlers=createOpaqueAuthHandlers(options);
  const router=Router();
  router.post("/login",handlers.login);
  router.get("/me",handlers.me);
  router.post("/logout",handlers.logout);
  router.post("/session/clear-stale",handlers.clearStale);
  if(options.recoveryHandlers){
    if(!candidateEnabled()||options.mode!=="tenant")throw new TypeError("Disposable recovery routes only");
    router.post("/recovery/request",options.recoveryHandlers.request);
    router.post("/recovery/consume",options.recoveryHandlers.consume);
  }
  if(options.privilegedService){
    router.post("/privileged/begin",handlers.beginPrivileged);
    router.post("/privileged/complete",handlers.completePrivileged);
  }
  return router;
}
module.exports={createOpaqueAuthHandlers,createOpaqueAuthRouter};

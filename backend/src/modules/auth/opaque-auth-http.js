"use strict";
const { Router } = require("express");
const { SESSION_COOKIE_NAME, MAX_SESSION_AGE_SECONDS, readSessionCookie, serializeSessionCookie, clearSessionCookie } = require("./session-cookie.js");
const { isCanonicalHttpsOrigin, hasTrustedRequestOrigin, deriveCsrfToken, verifyCsrfToken } = require("./session-csrf.js");
const { issueOpaqueSession, readOpaqueSession, revokeOpaqueSession, isOpaqueCredentialStale } = require("./opaque-session.repository.js");
const { validOrganizationId } = require("../../middleware/organization-context.js");

const VERSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const securityHeaders = new Set(["origin","referer","cookie","authorization","x-fmr-request","x-fmr-session-version","x-fmr-csrf"]);
function ambiguousHeaders(req) {
  if (!Array.isArray(req.rawHeaders) || req.rawHeaders.length % 2 !== 0) return true;
  const seen = new Set();
  for (let i=0;i<req.rawHeaders.length;i+=2) {
    const name=req.rawHeaders[i].toLowerCase();
    if (!securityHeaders.has(name)) continue;
    if (seen.has(name)) return true;
    seen.add(name);
  }
  return false;
}
const fail = (res,status,code,message) => res.status(status).json({success:false,code,message});
const invalidSession = res => fail(res,401,"SESSION_INVALID","Sign in again.");
const forbidden = res => fail(res,403,"REQUEST_FORBIDDEN","Request is not permitted.");
const changed = res => fail(res,409,"SESSION_CHANGED","Session changed. Sign in again.");
const unavailable = res => fail(res,503,"AUTH_UNAVAILABLE","Authentication temporarily unavailable.");

function createOpaqueAuthHandlers({pool,mode,expectedOrigin,csrfKey,verifyLogin,repository={issueOpaqueSession,readOpaqueSession,revokeOpaqueSession,isOpaqueCredentialStale}}={}) {
  if (!pool || !["legacy","tenant"].includes(mode) || !isCanonicalHttpsOrigin(expectedOrigin) ||
      !Buffer.isBuffer(csrfKey) || csrfKey.length!==32 || typeof verifyLogin!=="function") {
    throw new TypeError("Invalid opaque authentication configuration");
  }
  const key=Buffer.from(csrfKey);
  function boundary(req,res,unsafe=false) {
    res.set("Cache-Control","no-store");
    // Mounting application must configure explicitly trusted TLS ingress.
    if (req.secure!==true || ambiguousHeaders(req) || req.headers.authorization!==undefined) {
      forbidden(res);return false;
    }
    if (unsafe && (!hasTrustedRequestOrigin({origin:req.headers.origin,referer:req.headers.referer,expectedOrigin}) ||
        req.headers["x-fmr-request"]!=="1")) {
      forbidden(res);return false;
    }
    return true;
  }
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
      // Dependency must implement admission, password validation and MFA before activation.
      const verified=await verifyLogin({email:input.email,password:input.password,organizationId:mode==="tenant"?input.organizationId:null});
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
  return Object.freeze({login,me,logout,clearStale});
}
// Deliberately unmounted until frontend, rotation, admission, MFA and deployment gates.
function createOpaqueAuthRouter(options) {
  const handlers=createOpaqueAuthHandlers(options);
  const router=Router();
  router.post("/login",handlers.login);
  router.get("/me",handlers.me);
  router.post("/logout",handlers.logout);
  router.post("/session/clear-stale",handlers.clearStale);
  return router;
}
module.exports={createOpaqueAuthHandlers,createOpaqueAuthRouter};

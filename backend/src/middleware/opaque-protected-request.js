"use strict";
const { candidateEnabled } = require("../config/privileged-mfa-candidate.js");
const { digestSessionCredential }=require("../modules/auth/session-credential.js");
const { readSessionCookie } = require("../modules/auth/session-cookie.js");
const { verifyCsrfToken } = require("../modules/auth/session-csrf.js");
const { readOpaqueSession } = require("../modules/auth/opaque-session.repository.js");
const { VERSION, fail, invalidSession, forbidden, changed, unavailable, createRequestBoundary } = require("../modules/auth/opaque-request-boundary.js");
const { validOrganizationId } = require("./organization-context.js");

const roles = new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
// In-process provenance only: a request body, copied object or session ID
// cannot construct a transaction grant. One grant authorizes at most one attempt.
const transactionGrants = new WeakMap();
function consumeOpaqueTransactionGrant(access,pool,effect,proof=false) {
  const grant=transactionGrants.get(access);
  if(!grant || grant.pool!==pool || !["read","write"].includes(effect) || grant.effect!==effect)return false;
  transactionGrants.delete(access);
  return proof ? (grant.digest ? Object.freeze({digest:grant.digest}) : false) : true;
}
const safeMethods = new Set(["GET","HEAD"]);
const unsafeMethods = new Set(["POST","PUT","PATCH","DELETE"]);

function validContext(session,mode) {
  return session && typeof session.sid==="string" && VERSION.test(session.sid) &&
    Number.isSafeInteger(session.userId) && session.userId>0 && session.userId<=2147483647 &&
    typeof session.sessionVersion==="string" && VERSION.test(session.sessionVersion) && roles.has(session.role) &&
    (mode==="tenant" ?
      validOrganizationId(session.organizationId) && validOrganizationId(session.membershipId) &&
      typeof session.employeeId==="string" && Boolean(session.employeeId.trim()) :
      session.organizationId===null && session.membershipId===null);
}

/** Inactive request preflight. Does not grant database transaction authority.
 * A4.3/A5 must recheck this identity under business transaction locks,
 * enforce privileged step-up and record only successfully authorized activity.
 * No legacy req.user/req.tenantAccess compatibility alias. */
function createOpaqueProtectedRequest({pool,mode,expectedOrigin,csrfKey,readSession=readOpaqueSession}={}) {
  if(!pool || !["legacy","tenant"].includes(mode) ||
    !Buffer.isBuffer(csrfKey) || csrfKey.length!==32 || typeof readSession!=="function"){
    throw new TypeError("Invalid protected request configuration");
  }
  const boundary=createRequestBoundary(expectedOrigin);
  const key=Buffer.from(csrfKey);
  return function requireRoles(allowedRoles) {
    if(!Array.isArray(allowedRoles)||!allowedRoles.length||!allowedRoles.every(role=>roles.has(role))){
      throw new TypeError("Explicit protected route roles required");
    }
    const permitted=new Set(allowedRoles);
    return async function authenticateOpaqueRequest(req,res,next) {
      const unsafe=unsafeMethods.has(req.method);
      if(!unsafe&&!safeMethods.has(req.method)){
        res.set("Cache-Control","no-store");
        return fail(res,405,"METHOD_NOT_ALLOWED","Request method is not permitted.");
      }
      if(!boundary(req,res,unsafe))return;
      if(Object.hasOwn(req,"opaqueAccess") || req.user!==undefined || req.tenantAccess!==undefined)return forbidden(res);
      const credential=readSessionCookie(req.headers.cookie);
      if(!credential)return invalidSession(res);
      const version=req.headers["x-fmr-session-version"];
      if(typeof version!=="string"||!VERSION.test(version))return changed(res);
      if(unsafe&&!verifyCsrfToken(req.headers["x-fmr-csrf"],credential,key))return forbidden(res);
      let session,candidate;
      try {
        candidate=candidateEnabled();
        if(candidate && mode!=="tenant")return invalidSession(res);
        // No activity write on preflight, including requests ultimately denied.
        session=await readSession(pool,{mode,credential,touch:false});
      }catch{return unavailable(res);}
      if(!validContext(session,mode))return invalidSession(res);
      if(session.sessionVersion!==version)return changed(res);
      if(!permitted.has(session.role))return fail(res,403,"ACCESS_DENIED","Access is not permitted.");
      // Only projected server-derived metadata; never attach credential or CSRF.
      const access=Object.freeze({mode,identity:Object.freeze({userId:session.userId,sid:session.sid}),
        sessionVersion:session.sessionVersion,organizationId:session.organizationId,
        membershipId:session.membershipId,role:session.role});
      transactionGrants.set(access,{pool,effect:unsafe?"write":"read",...(candidate?{digest:digestSessionCredential(credential)}:{})});
      Object.defineProperty(req,"opaqueAccess",{value:access,enumerable:false,writable:false,configurable:false});
      return next();
    };
  };
}
module.exports={createOpaqueProtectedRequest,consumeOpaqueTransactionGrant};

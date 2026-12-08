"use strict";
const { isCanonicalHttpsOrigin, hasTrustedRequestOrigin } = require("./session-csrf.js");

const VERSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const securityHeaders = new Set(["origin","referer","cookie","authorization","x-fmr-request","x-fmr-session-version","x-fmr-csrf"]);

function ambiguousHeaders(req) {
  if (!Array.isArray(req.rawHeaders) || req.rawHeaders.length % 2 !== 0) return true;
  const seen = new Set();
  for (let i=0;i<req.rawHeaders.length;i+=2) {
    if(typeof req.rawHeaders[i]!=="string")return true;
    const name=req.rawHeaders[i].toLowerCase();
    if(!securityHeaders.has(name))continue;
    if(seen.has(name))return true;
    seen.add(name);
  }
  return false;
}

const fail = (res,status,code,message) => res.status(status).json({success:false,code,message});
const invalidSession = res => fail(res,401,"SESSION_INVALID","Sign in again.");
const forbidden = res => fail(res,403,"REQUEST_FORBIDDEN","Request is not permitted.");
const changed = res => fail(res,409,"SESSION_CHANGED","Session changed. Sign in again.");
const unavailable = res => fail(res,503,"AUTH_UNAVAILABLE","Authentication temporarily unavailable.");

function createRequestBoundary(expectedOrigin) {
  if(!isCanonicalHttpsOrigin(expectedOrigin))throw new TypeError("Invalid trusted origin");
  return function boundary(req,res,unsafe=false) {
    res.set("Cache-Control","no-store");
    // The eventual mount must establish explicitly trusted HTTPS ingress.
    if(req.secure!==true || !req.headers || ambiguousHeaders(req) || req.headers.authorization!==undefined){
      forbidden(res);return false;
    }
    if(unsafe && (!hasTrustedRequestOrigin({origin:req.headers.origin,referer:req.headers.referer,expectedOrigin}) ||
        req.headers["x-fmr-request"]!=="1")){
      forbidden(res);return false;
    }
    return true;
  };
}
module.exports={VERSION,fail,invalidSession,forbidden,changed,unavailable,createRequestBoundary};

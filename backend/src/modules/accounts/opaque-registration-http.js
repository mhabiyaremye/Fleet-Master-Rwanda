"use strict";
const {Router}=require("express");
const {isIP}=require("node:net");
const {SESSION_COOKIE_NAME}=require("../auth/session-cookie.js");
const {createRequestBoundary,fail,forbidden,changed,unavailable}=require("../auth/opaque-request-boundary.js");

const fields=["firstname","lastname","employeeId","gender","email","password"];
const identityConstraints=new Set(["users_email_key","users_normalized_email_key","users_employee_id_key"]);
const invalid=res=>fail(res,400,"INVALID_REGISTRATION_INPUT","Invalid registration details.");
function clean(value,limit){
 if(typeof value!=="string"||/[\x00-\x1f\x7f]/.test(value)||Buffer.byteLength(value,"utf8")>limit)return null;
 return value.trim()||null;
}
function validate(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==fields.length||
    !fields.every(field=>Object.hasOwn(input,field)))return null;
 const firstname=clean(input.firstname,200),lastname=clean(input.lastname,200),
   employeeId=clean(input.employeeId,128),email=clean(input.email,254);
 const {gender,password}=input;
 if(!firstname||!lastname||!employeeId||!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||
    !["Male","Female"].includes(gender)||typeof password!=="string"||!password||
    password.includes("\0")||Buffer.byteLength(password,"utf8")>1024)return null;
 // Only transport bounds here. The shared server password policy determines
 // minimum length, Unicode handling, blocklist and approved hash parameters.
 return {firstname,lastname,employeeId,email,gender,password};
}
function cookiePresent(header){
 if(header===undefined)return false;
 if(typeof header!=="string"||header.length>16384||/[\r\n\0]/.test(header))return true;
 return header.split(";").some(part=>part.split("=")[0].trim()===SESSION_COOKIE_NAME);
}
function jsonRequest(req){
 const contentType=req.headers["content-type"];
 if(typeof contentType!=="string"||!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(contentType))return false;
 if(req.headers["content-encoding"]!==undefined&&req.headers["content-encoding"]!=="identity")return false;
 const seen=new Set();
 for(let i=0;i<req.rawHeaders.length;i+=2){
  const name=req.rawHeaders[i].toLowerCase();
  if(!["content-type","content-encoding","content-length"].includes(name))continue;
  if(seen.has(name))return false;
  seen.add(name);
 }
 return true;
}

/** Inactive single-company registration adapter. Every dependency is required:
 * trustedSourceIp(req) derives validated ingress identity, never blindly trusts
 * forwarded headers; acquireAdmission({operation,email,sourceIp}) shares account/IP
 * accounting with login and returns {status:200,release} or {status:429,retryAfter}
 * /{status:503}. It must normalize email using the same DB identity semantics.
 * hashNewPassword(password) performs the approved shared policy and returns
 * {status:200,hash} or {status:400}/{status:503}; no legacy fallback.
 * No dependency may log secrets. No mounting until A6/A7, parser/ingress and
 * restricted database role/ownership acceptance. Lease release must be bounded.
 */
function createOpaqueRegistrationHandler({mode,expectedOrigin,pool,trustedSourceIp,acquireAdmission,hashNewPassword}={}){
 if(mode!=="legacy"||!pool||typeof pool.query!=="function"||
   ![trustedSourceIp,acquireAdmission,hashNewPassword].every(fn=>typeof fn==="function"))
  throw new TypeError("Explicit registration security dependencies required");
 const boundary=createRequestBoundary(expectedOrigin);
 return async function register(req,res){
  if(!boundary(req,res,true))return;
  // Candidate cannot run in a tenant or mixed-mode process.
  if(process.env.TENANT_ONLY_MODE==="true"||process.env.TENANT_INTEGRATION_ENABLED==="true")return forbidden(res);
  if(req.method!=="POST")return fail(res,405,"METHOD_NOT_ALLOWED","Request method is not permitted.");
  // Public registration is anonymous only. Never clear an existing cookie or
  // accept a session proof here, including stale/malformed named cookies.
  if(cookiePresent(req.headers.cookie)||req.headers["x-fmr-session-version"]!==undefined||
    req.headers["x-fmr-csrf"]!==undefined)return changed(res);
  if(!jsonRequest(req))return invalid(res);
  const input=validate(req.body);
  if(!input)return invalid(res);
  let lease=null,outcome;
  try{
   const sourceIp=await trustedSourceIp(req);
   if(typeof sourceIp!=="string"||!isIP(sourceIp))return unavailable(res);
   const admission=await acquireAdmission({operation:"register",email:input.email,sourceIp});
   if(admission?.status===429&&Number.isSafeInteger(admission.retryAfter)&&admission.retryAfter>0&&admission.retryAfter<=999999){
    res.set("Retry-After",String(admission.retryAfter));
    return fail(res,429,"AUTH_THROTTLED","Try again later.");
   }
   if(admission?.status!==200||typeof admission.release!=="function")return unavailable(res);
   lease=admission;
   const result=await hashNewPassword(input.password);
   if(result?.status===400)outcome="invalid";
   else if(result?.status!==200||typeof result.hash!=="string"||!result.hash||
      result.hash===input.password||Buffer.byteLength(result.hash,"utf8")>1024)outcome="unavailable";
   else{
    // No role, approval, organization or session fields can enter this query.
    // The reviewed hash provider, not this shape check, guarantees hash security.
    try{
     const saved=await pool.query(
      "INSERT INTO public.users (firstname,lastname,employee_id,gender,email,password,role,status) VALUES ($1,$2,$3,$4,$5,$6,NULL,'pending')",
      [input.firstname,input.lastname,input.employeeId,input.gender,input.email,result.hash]);
     outcome=saved.rowCount===1?"created":"unavailable";
    }catch(error){
     if(error?.code==="23505"&&identityConstraints.has(error.constraint))outcome="conflict";
     else outcome="unavailable";
    }
   }
  }catch{outcome="unavailable";}
  finally{
   input.password="";
   if(lease){try{await lease.release();}catch{outcome="unavailable";}}
  }
  if(outcome==="created")return res.status(201).json({success:true,message:"User added"});
  if(outcome==="invalid")return invalid(res);
  if(outcome==="conflict")return fail(res,409,"REGISTRATION_CONFLICT","Unable to create account with these details.");
  return unavailable(res);
 };
}
function createOpaqueRegistrationRouter(options){
 const router=Router();
 router.post("/register",createOpaqueRegistrationHandler(options));
 return router;
}
module.exports={createOpaqueRegistrationHandler,createOpaqueRegistrationRouter};

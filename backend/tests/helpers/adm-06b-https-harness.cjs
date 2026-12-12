"use strict";
// Test-only composition: never imported by app.js or any deployed route.
const express=require("express");
const {createOpaqueAuthHandlers}=require("../../src/modules/auth/opaque-auth-http.js");
const {createOpaqueProtectedRequest}=require("../../src/middleware/opaque-protected-request.js");
const {withOpaqueTenantTransaction}=require("../../src/middleware/opaque-tenant-transaction.js");
const {TenantAccessDenied}=require("../../src/middleware/tenant-transaction.js");
const {assertTenantRuntime}=require("../../src/config/tenant-runtime-guard.js");
const {admissionIntegrationAllowed}=require("../../src/modules/auth/shared-auth-admission.mts");
const {createAdmittedCredentialVerifier}=require("../../src/modules/auth/admitted-credential-verifier.mts");
const {resolve}=require("node:path");
function createHarness({pool,acquire,verify,csrfKey,expectedOrigin,vehicleIds}){
 if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06B_INTEGRATION!=="1"||process.env.TENANT_ONLY_MODE!=="true"||
    !/^https:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(expectedOrigin)||!Array.isArray(vehicleIds)||vehicleIds.length!==2||
    !vehicleIds.every(x=>Number.isSafeInteger(x)&&x>0))throw Error("Disposable HTTPS harness only");
 const app=express();app.disable("x-powered-by");app.set("trust proxy",false);
 app.use((req,res,next)=>{
  res.set("Cache-Control","no-store");
  if(!req.socket.encrypted||!req.secure||req.headers.host!==new URL(expectedOrigin).host||
     req.headers.forwarded!==undefined||req.headers["x-forwarded-proto"]!==undefined)
   return res.status(403).json({success:false,code:"REQUEST_FORBIDDEN"});
  next();
 });
 app.use(express.json({limit:"4kb",inflate:false}));
 const admitted=createAdmittedCredentialVerifier({acquire,verify:async args=>{
  await assertTenantRuntime(pool);
  return verify(args);
 }});
 const options={pool,mode:"tenant",expectedOrigin,csrfKey};
 // Bind the actual socket to the verifier. Never accept sourceIp in JSON.
 const auth=handler=>(req,res)=>createOpaqueAuthHandlers({...options,verifyLogin:()=>admitted(req)})[handler](req,res);
 const root="/api/tenant/auth";
 app.post(root+"/login",auth("login"));app.get(root+"/me",auth("me"));app.post(root+"/logout",auth("logout"));app.post(root+"/session/clear-stale",auth("clearStale"));
 const roles=["Fleet Manager"];
 const preflight=createOpaqueProtectedRequest(options)(roles);
 function operation(effect){return async(req,res)=>{
  try{
   const value=await withOpaqueTenantTransaction(pool,req.opaqueAccess,{allowedRoles:roles,effect,touch:effect==="write"},async(client,ctx)=>{
    if(effect==="write"){
     // Fixed synthetic record mutation, no caller-controlled SQL or identity.
     if(!req.body||Object.keys(req.body).length!==1||!vehicleIds.includes(req.body.vehicleId))return {denied:true};
     const r=await client.query("UPDATE public.vehicles SET make='Opaque fixture updated' WHERE vehicle_id=$1 AND organization_id=$2",[req.body.vehicleId,ctx.organizationId]);
     if(r.rowCount!==1)throw new TenantAccessDenied();
    }
    const r=await client.query("SELECT vehicle_id,make FROM public.vehicles WHERE vehicle_id=ANY($1::int[]) AND organization_id=$2 ORDER BY vehicle_id",[vehicleIds,ctx.organizationId]);
    return {organizationId:ctx.organizationId,rows:r.rows};
   });
   if(value.denied)return res.status(400).json({success:false,code:"INVALID_INPUT"});
   return res.json({success:true,...value});
  }catch(error){return res.status(error instanceof TenantAccessDenied?403:503).json({success:false,code:error instanceof TenantAccessDenied?"ACCESS_DENIED":"AUTH_UNAVAILABLE"});}
 };}
 app.get("/api/tenant/vehicles",preflight,operation("read"));
 app.post("/api/tenant/vehicles",preflight,(req,res,next)=>{
  if(!req.body||Object.keys(req.body).length!==1||!vehicleIds.includes(req.body.vehicleId))return res.status(400).json({success:false,code:"INVALID_INPUT"});
  next();
 },operation("write"));
 app.get("/",(_req,res)=>res.type("html").send('<!doctype html><html><head><meta charset="utf-8"><title>Disposable session acceptance</title></head><body>Disposable cookie integration</body></html>'));
 app.get("/cookie-api.js",(_req,res)=>res.type("application/javascript").sendFile(resolve(__dirname,"../../../frontend/src/services/cookie-api.js")));
 app.use((_req,res)=>res.status(404).json({success:false,code:"NOT_FOUND"}));
 app.use((_error,_req,res,_next)=>res.status(400).json({success:false,code:"INVALID_INPUT"}));
 return app;
}
module.exports={createHarness};

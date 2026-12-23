"use strict";
const express=require("express");
const pool=require("../../config/database.js");
const {assertTenantRuntime}=require("../../config/tenant-runtime-guard.js");
const {tenantLogin}=require("./tenant-login.service.js");
const {authenticateTenant}=require("../../middleware/tenant-authentication.js");
const {withTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {createOpaqueAuthRouter}=require("./opaque-auth-http.js");
const {forbidden,unavailable}=require("./opaque-request-boundary.js");
const router=express.Router();
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use((req,res,next)=>{
 try{
  if(!candidateEnabled())return next();
  if(req.socket.remoteAddress!=="127.0.0.1" || req.secure!==true)return forbidden(res);
  const config=req.app.locals.c5OpaqueAuth;
  if(!config || typeof config.verifyLogin!=="function" || !config.privilegedService)return unavailable(res);
  // Terminal candidate composition: unmatched paths must not reach JWT routes.
  const candidate=createOpaqueAuthRouter({pool,mode:"tenant",expectedOrigin:config.expectedOrigin,
    csrfKey:config.csrfKey,verifyLogin:config.verifyLogin,privilegedService:config.privilegedService,recoveryHandlers:config.recoveryHandlers});
  candidate.use((r,s)=>forbidden(s));
  return candidate(req,res,next);
 }catch{return unavailable(res);}
});
router.post("/login",async(req,res)=>{
 try{
  const result=await tenantLogin({email:req.body?.email,password:req.body?.password,organizationId:req.body?.organizationId,deviceInfo:req.get("user-agent")??null});
  return res.status(result.status).json(result.body);
 }catch{console.error("Tenant login failed");return res.status(500).json({success:false,code:"LOGIN_FAILED"});}
});
router.get("/me",authenticateTenant,async(req,res)=>{
 try{
  const profile=await withTenantTransaction(pool,{...req.tenantAccess,allowedRoles:["admin","Fleet Manager","Driver","Finance Manager"]},async(client,ctx)=>{
   const {rows:[u]}=await client.query("SELECT firstname,lastname FROM public.users WHERE id=$1",[ctx.userId]);
   return {...u,role:ctx.role,organizationId:ctx.organizationId,membershipId:ctx.membershipId,employeeId:ctx.employeeId};
  });
  return res.json({success:true,profile});
 }catch(e){return res.status(e.code==="TENANT_ACCESS_DENIED"?401:500).json({success:false,code:e.code==="TENANT_ACCESS_DENIED"?"INVALID_TENANT_SESSION":"PROFILE_FAILED"});}
});
router.post("/logout",authenticateTenant,async(req,res)=>{
 try{
  await assertTenantRuntime(pool);
  const {identity,organizationId}=req.tenantAccess;
  const r=await pool.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=$1 AND user_id=$2 AND organization_id=$3 AND membership_id IS NOT NULL AND COALESCE(to_jsonb(user_sessions)->>'credential_kind','legacy_jwt') = 'legacy_jwt' AND revoked_at IS NULL",[identity.sid,identity.userId,organizationId]);
  return res.status(r.rowCount===1?204:401).end();
 }catch{return res.status(500).json({success:false,code:"LOGOUT_FAILED"});}
});
module.exports=router;

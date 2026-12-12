"use strict";
const {integrationAllowed}=require("../../config/membership-integration-executor.js");
const statuses=Object.freeze({INVALID_MEMBERSHIP_LIFECYCLE:400,MEMBERSHIP_ACCESS_DENIED:403,MEMBERSHIP_NOT_FOUND:404,MEMBERSHIP_STATE_CONFLICT:409,MEMBERSHIP_CUSTODY_CONFLICT:409});
function lifecycleEnabled(req){
 return process.env.ADM04B_INTEGRATION==="true"&&integrationAllowed(process.env)&&!!req.app.locals.membershipExecutor&&["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress);
}
function lifecycleHttp(kind){
 return async(req,res)=>{
  if(!lifecycleEnabled(req))return res.status(404).json({success:false,code:"NOT_FOUND"});
  if(Object.keys(req.query).length||(kind==="transition"&&!req.is("application/json")))return res.status(400).json({success:false,code:"INVALID_MEMBERSHIP_LIFECYCLE"});
  const token=req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  try{
   const {membershipLifecycle}=require("./tenant-membership-lifecycle.mts");
   const work=kind==="transition"?{kind,body:req.body}:kind==="operation"?{kind,operationId:req.params.operationId}:{kind};
   const result=await membershipLifecycle(req.app.locals.membershipExecutor,process.env.JWT_SECRET,token,req.params.membershipId,work);
   if(!result.ok)return res.status(statuses[result.code]??500).json({success:false,code:result.code});
   return res.json({success:true,lifecycle:result});
  }catch{
   return res.status(503).json({success:false,code:"MEMBERSHIP_LIFECYCLE_UNCONFIRMED"});
  }
 };
}
module.exports={lifecycleEnabled,lifecycleHttp};

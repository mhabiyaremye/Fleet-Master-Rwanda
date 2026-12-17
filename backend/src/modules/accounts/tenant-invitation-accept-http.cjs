"use strict";
const {enabled}=require("../../config/invitation-acceptance-integration-executor.cjs");
const {acceptExistingInvitation}=require("./tenant-invitation-accept.cjs");
function acceptanceHttp(action){
 return async(req,res)=>{
  const pool=req.app.locals.invitationAcceptanceExecutor;
  if(!pool||!enabled(process.env)||!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress))return res.status(404).json({success:false,code:"NOT_FOUND"});
  if(Object.keys(req.query).length)return res.status(400).json({success:false,code:"INVALID_INVITATION_ACCEPTANCE"});
  if(action==="availability")return res.json({success:true,available:true});
  if(!req.is("application/json"))return res.status(400).json({success:false,code:"INVALID_INVITATION_ACCEPTANCE"});
  const token=req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  if(!token)return res.status(401).json({success:false,code:"INVALID_TENANT_SESSION"});
  try{
   const result=await acceptExistingInvitation(pool,process.env.JWT_SECRET,token,req.body);
   if(!result.ok)return res.status(403).json({success:false,code:"INVITATION_ACCEPTANCE_DENIED"});
   return res.status(201).json({success:true,acceptance:result});
  }catch{return res.status(503).json({success:false,code:"INVITATION_OUTCOME_UNCONFIRMED"});}
 };
}
module.exports={acceptanceHttp};

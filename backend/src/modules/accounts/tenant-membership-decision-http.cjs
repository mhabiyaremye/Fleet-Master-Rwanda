"use strict";
const {decideTenantMembership}=require("./tenant-membership-mutation.mts");
const {integrationAllowed}=require("../../config/membership-integration-executor.js");
const statuses=Object.freeze({INVALID_MEMBERSHIP_DECISION:400,MEMBERSHIP_ACCESS_DENIED:403,MEMBERSHIP_NOT_FOUND:404,MEMBERSHIP_STATE_CONFLICT:409});
async function membershipDecisionHttp(req,res){
 const executor=req.app.locals.membershipExecutor;
 if(!executor||!integrationAllowed(process.env)||!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress))return res.status(404).json({success:false,code:"NOT_FOUND"});
 if(!req.is("application/json"))return res.status(400).json({success:false,code:"INVALID_MEMBERSHIP_DECISION"});
 const token=req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
 try{
  const decision=await decideTenantMembership(executor,process.env.JWT_SECRET,token,req.params.membershipId,req.body);
  if(!decision.ok)return res.status(statuses[decision.code]??500).json({success:false,code:decision.code});
  return res.json({success:true,decision});
 }catch{
  // Never expose SQL details or retry. A failure may follow a committed write.
  return res.status(503).json({success:false,code:"MEMBERSHIP_OUTCOME_UNCONFIRMED"});
 }
}
module.exports={membershipDecisionHttp};

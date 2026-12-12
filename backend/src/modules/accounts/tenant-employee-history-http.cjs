"use strict";
const pool=require("../../config/database.js");
const {auditIntegrationAllowed}=require("../../config/audit-integration-reader.js");
const statuses=Object.freeze({INVALID_HISTORY_QUERY:400,HISTORY_ACCESS_DENIED:403,HISTORY_NOT_FOUND:404});
function historyEnabled(req){
 return auditIntegrationAllowed(process.env)&&!!req.app.locals.auditReader&&["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress);
}
async function historyHttp(req,res){
 if(!historyEnabled(req))return res.status(404).json({success:false,code:"NOT_FOUND"});
 try{
  const token=req.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  const {employeeHistory}=require("./tenant-employee-history.mts");
  const r=await employeeHistory(pool,req.app.locals.auditReader,process.env.JWT_SECRET,token,req.params.membershipId,req.params.kind,req.query);
  if(!r.ok)return res.status(statuses[r.code]??500).json({success:false,code:r.code});
  return res.json({success:true,history:r});
 }catch{return res.status(503).json({success:false,code:"HISTORY_UNAVAILABLE"});}
}
module.exports={historyEnabled,historyHttp};

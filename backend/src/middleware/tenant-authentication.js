"use strict";
const { candidateEnabled } = require("../config/privileged-mfa-candidate.js");
const jwt=require("jsonwebtoken");
const {validOrganizationId}=require("./organization-context.js");
const audience="fleet-master-tenant",issuer="fleet-master";
function verifyTenantToken(token,secret){
  if(candidateEnabled())return null;
 try{
  const c=jwt.verify(token,secret,{algorithms:["HS256"],audience,issuer});
  if(!Number.isSafeInteger(c.userId)||c.userId<1||c.userId>2147483647||typeof c.sid!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.sid)||!validOrganizationId(c.organizationId)||!Number.isSafeInteger(c.exp))return null;
  return Object.freeze({identity:Object.freeze({userId:c.userId,sid:c.sid}),organizationId:c.organizationId});
 }catch{return null;}
}
function authenticateTenant(req,res,next){
 const header=req.get("authorization");
 const match=typeof header==="string"&&/^Bearer ([^\s]+)$/.exec(header);
 const access=match&&verifyTenantToken(match[1],process.env.JWT_SECRET);
 if(!access)return res.status(401).json({success:false,code:"INVALID_TENANT_SESSION"});
 req.tenantAccess=access;return next();
}
module.exports={authenticateTenant,verifyTenantToken,audience,issuer};

"use strict";
const { candidateEnabled } = require("../../config/privileged-mfa-candidate.js");
const jwt=require("jsonwebtoken");
const {assertTenantRuntime}=require("../../config/tenant-runtime-guard.js");
const pool=require("../../config/database.js");
const {verifyCredentials,invalidCredentials,invalidInput}=require("./auth.service.js");
const {createOrganizationSession}=require("./organization-session.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const {audience,issuer}=require("../../middleware/tenant-authentication.js");
async function tenantLogin({email,password,organizationId,deviceInfo=null}={}){
  if(candidateEnabled())return invalidCredentials();
 if(!validOrganizationId(organizationId))return invalidInput();
 await assertTenantRuntime(pool);
 const verified=await verifyCredentials({email,password});
 if(!verified.user)return verified;
 const client=await pool.connect();let destroy=false;
 try{
  await client.query("BEGIN");
  await assertTenantRuntime(client);
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  // Ensure the verified credential has not changed between verification and issuance.
  const check=await client.query("SELECT 1 FROM public.users WHERE id=$1 AND password=$2 AND status='approved' FOR SHARE",[verified.user.id,verified.user.password]);
  if(check.rowCount!==1){await client.query("ROLLBACK");return invalidCredentials();}
  const session=await createOrganizationSession(client,{verifiedUserId:verified.user.id,organizationId,deviceInfo});
  if(!session){await client.query("ROLLBACK");return invalidCredentials();}
  const exp=Math.floor(Date.parse(session.expiresAt)/1000);
  const token=jwt.sign({userId:session.userId,sid:session.sid,organizationId:session.organizationId,exp},process.env.JWT_SECRET,{algorithm:"HS256",audience,issuer});
  const result=await client.query("COMMIT");
  if(result.command!=="COMMIT"){destroy=true;throw Error("Tenant session commit failed");}
  return {status:200,body:{success:true,token,role:session.role,organizationId:session.organizationId,membershipId:session.membershipId}};
 }catch(e){try{await client.query("ROLLBACK");}catch{destroy=true;}throw e;}finally{client.release(destroy);}
}
module.exports={tenantLogin};

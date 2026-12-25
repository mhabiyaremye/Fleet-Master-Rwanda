"use strict";
const { candidateEnabled } = require("../../config/privileged-mfa-candidate.js");

const {randomUUID}=require("node:crypto");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const roles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);

// Internal primitive only. The calling authentication service MUST first verify
// credentials, and MUST NOT accept verifiedUserId from an HTTP request body.
// Use a dedicated transaction client; return to the caller only after COMMIT.
// This function does not issue JWTs or activate organization login.
async function createOrganizationSession(client,{verifiedUserId,organizationId,deviceInfo=null}={}){
  if(candidateEnabled())return null;
 if(!Number.isSafeInteger(verifiedUserId)||verifiedUserId<1||verifiedUserId>2147483647||
    !validOrganizationId(organizationId)||
    (deviceInfo!==null&&(typeof deviceInfo!=="string"||Buffer.byteLength(deviceInfo,"utf8")>1024)))return null;
 const sid=randomUUID();
 // Lock the authority rows until the caller commits. Account/membership changes
 // must serialize against session creation. Later requests recheck live authority.
 const result=await client.query(`
 WITH authority AS (
   SELECT u.id AS user_id,m.membership_id,m.organization_id,m.role
   FROM public.users u
   JOIN public.organization_memberships m ON m.user_id=u.id
   JOIN public.organizations o ON o.organization_id=m.organization_id
   WHERE u.id=$1 AND m.organization_id=$2
     AND u.status='approved' AND m.status='approved' AND o.status='active'
     AND m.role IN ('admin','Fleet Manager','Finance Manager','Driver')
     AND m.employee_id IS NOT NULL
   FOR SHARE OF u,m,o
 ), created AS (
   INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at,device_info)
   SELECT $3,user_id,organization_id,membership_id,
          statement_timestamp()+interval '8 hours',$4
   FROM authority
   RETURNING id,user_id,organization_id,membership_id,expires_at
 )
 SELECT c.id,c.user_id,c.organization_id::text AS organization_id,
        c.membership_id::text AS membership_id,c.expires_at,a.role
 FROM created c JOIN authority a ON a.membership_id=c.membership_id
 `,[verifiedUserId,organizationId,sid,deviceInfo]);
 if(result.rows.length===0)return null;
 if(result.rows.length!==1)throw Error("Unexpected organization session cardinality");
 const row=result.rows[0];
 if(row.id!==sid||row.user_id!==verifiedUserId||row.organization_id!==organizationId||
    !validOrganizationId(row.membership_id)||!roles.has(row.role)||
    !(row.expires_at instanceof Date)||!Number.isFinite(row.expires_at.getTime()))throw Error("Unexpected organization session identity");
 return Object.freeze({sid:row.id,userId:row.user_id,organizationId:row.organization_id,membershipId:row.membership_id,role:row.role,expiresAt:row.expires_at.toISOString()});
}
module.exports={createOrganizationSession};

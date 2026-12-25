"use strict";
const { candidateEnabled } = require("../config/privileged-mfa-candidate.js");

// Dormant foundation: callers must supply a verified JWT identity and the explicit
// selected organization. No legacy role fallback. Not mounted on live routes.
const roles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validOrganizationId(value){
 return typeof value==="string"&&/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
}
async function resolveOrganizationContext(client,identity,organizationId,{lock=false}={}){
  if(candidateEnabled())return null;
 if(!identity||!Number.isSafeInteger(identity.userId)||identity.userId<1||identity.userId>2147483647||
    typeof identity.sid!=="string"||!uuid.test(identity.sid)||!validOrganizationId(organizationId))return null;
 const result=await client.query(`
 SELECT s.organization_id::text AS organization_id,m.membership_id::text AS membership_id,
        s.user_id,m.employee_id,m.role
 FROM public.user_sessions s
 JOIN public.users u ON u.id=s.user_id
 JOIN public.organization_memberships m ON m.membership_id=s.membership_id
  AND m.organization_id=s.organization_id AND m.user_id=s.user_id
 JOIN public.organizations o ON o.organization_id=s.organization_id
 WHERE s.id=$1 AND s.user_id=$2 AND s.organization_id=$3
  AND COALESCE(to_jsonb(s)->>'credential_kind','legacy_jwt') = 'legacy_jwt'
  AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
  AND s.last_activity_at>clock_timestamp()-INTERVAL '10 minutes'
  AND u.status='approved' AND m.status='approved' AND o.status='active'
 ${lock===true?"FOR SHARE OF u,m,o,s":""}
 `,[identity.sid,identity.userId,organizationId]);
 if(result.rows.length!==1)return null;
 const row=result.rows[0];
 if(row.organization_id!==organizationId||row.user_id!==identity.userId||
    !validOrganizationId(row.membership_id)||!roles.has(row.role)||
    typeof row.employee_id!=="string"||!row.employee_id.trim())return null;
 return Object.freeze({organizationId:row.organization_id,membershipId:row.membership_id,userId:row.user_id,employeeId:row.employee_id,role:row.role});
}
module.exports={resolveOrganizationContext,validOrganizationId};

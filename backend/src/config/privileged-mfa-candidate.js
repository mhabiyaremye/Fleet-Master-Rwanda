"use strict";
// Explicit CI-only candidate. Misconfiguration must never fall back to legacy.
function candidateEnabled() {
  const e=process.env;
  if(e.FMR_C5_ENFORCEMENT===undefined)return false;
  if(e.FMR_C5_ENFORCEMENT!=="1" || e.CI!=="true" || e.NODE_ENV==="production" ||
    e.DATABASE_URL || e.TENANT_ONLY_MODE!=="true" || e.RUN_ADM06D2C5_INTEGRATION!=="1" ||
    (e.DB_HOST??e.db_host)!=="127.0.0.1" || (e.DB_NAME??e.db_name)!=="fleet_master_assignment_test" ||
    (e.DB_USER??e.db_user)!=="fleet_master_c5_runtime_ci")throw Error("Invalid disposable MFA candidate configuration");
  return true;
}
async function lockCandidateAssurance(client,{sid,version,digest,userId,organizationId,membershipId,role}) {
  if(!candidateEnabled())throw Error("MFA candidate not enabled");
  if(!Buffer.isBuffer(digest)||digest.length!==32)return false;
  if(role==="Driver")return true;
  if(!["admin","Fleet Manager","Finance Manager"].includes(role))return false;
  const result=await client.query("SELECT fmr_mfa.lock_c5_session_assurance($1,$2,$3,$4,$5,$6,$7) AS allowed",
    [sid,version,digest,userId,organizationId,membershipId,role]);
  return result.rowCount===1 && result.rows[0].allowed===true;
}
module.exports={candidateEnabled,lockCandidateAssurance};

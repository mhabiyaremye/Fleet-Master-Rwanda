"use strict";
const { candidateEnabled, lockCandidateAssurance } = require("../../config/privileged-mfa-candidate.js");
const { randomUUID } = require("node:crypto");
const { generateSessionCredential, isSessionCredential, digestSessionCredential } = require("./session-credential.js");
const { validOrganizationId } = require("../../middleware/organization-context.js");
const { assertTenantRuntime } = require("../../config/tenant-runtime-guard.js");

const roles = new Set(["admin", "Fleet Manager", "Finance Manager", "Driver"]);
const modes = new Set(["legacy", "tenant"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validUserId = id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
const validVersion = value => typeof value === "string" && uuid.test(value);

/** No raw PG errors: details may contain sensitive data. No retry on ambiguous commit. */
async function transaction(pool, mode, work) {
  let client, begun = false, destroy = false;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    begun = true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
    if (mode === "tenant") {
      if (process.env.TENANT_ONLY_MODE !== "true") throw Error("Tenant runtime not enabled");
      await assertTenantRuntime(client);
    }
    const result = await work(client);
    const committed = await client.query("COMMIT");
    begun = false;
    if (committed.command !== "COMMIT") { destroy = true; throw Error("Commit not confirmed"); }
    return result;
  } catch {
    if (begun) {
      try { await client.query("ROLLBACK"); } catch { destroy = true; }
    }
    // A transport failure during COMMIT is ambiguous; discard connection and fail closed.
    destroy = true;
    const error = new Error("Session repository operation failed");
    error.code = "SESSION_REPOSITORY_FAILED";
    throw error;
  } finally {
    if (client) client.release(destroy);
  }
}

/** Lock account before session rows, serializing issuance with password/status changes.
 * verifiedPasswordHash is the stored hash already checked by trusted credential service.
 * It must never be sourced from an HTTP body. */
async function authority(client, userId, organizationId, verifiedPasswordHash) {
  const checked = verifiedPasswordHash !== undefined;
  const { rows: [user] } = await client.query(
    "SELECT id,role,firstname,lastname FROM public.users WHERE id=$1 AND status='approved'" +
      (checked ? " AND password=$2" : "") + " FOR SHARE",
    checked ? [userId, verifiedPasswordHash] : [userId]
  );
  if (!user) return null;
  if (organizationId === null) {
    return roles.has(user.role) ? { role: user.role, membershipId: null, employeeId: null, firstname: user.firstname, lastname: user.lastname } : null;
  }
  const { rows: [member] } = await client.query(`
    SELECT m.membership_id::text AS membership_id,m.role,m.employee_id
    FROM public.organization_memberships m
    JOIN public.organizations o ON o.organization_id=m.organization_id
    WHERE m.user_id=$1 AND m.organization_id=$2 AND m.status='approved' AND o.status='active'
    FOR SHARE OF m,o`, [userId, organizationId]);
  return member && roles.has(member.role) && typeof member.employee_id === "string" && member.employee_id.trim()
    ? { role: member.role, membershipId: member.membership_id, employeeId: member.employee_id, firstname: user.firstname, lastname: user.lastname } : null;
}

function publicSession(row, auth) {
  return Object.freeze({
    sid: row.id, userId: row.user_id, organizationId: row.organization_id,
    membershipId: row.membership_id, employeeId: auth.employeeId, role: auth.role,
    firstname: auth.firstname, lastname: auth.lastname,
    sessionVersion: row.session_version, expiresAt: row.expires_at.toISOString(),
    lastActivityAt: row.last_activity_at.toISOString(),
  });
}
const projection = "s.id,s.user_id,s.organization_id::text AS organization_id,s.membership_id::text AS membership_id,s.session_version,s.expires_at,s.last_activity_at";

/** Inactive until paired route cutover. Return raw credential only after confirmed commit. */
async function issueOpaqueSession(pool, { mode, verifiedUserId, verifiedPasswordHash, organizationId = null, deviceInfo = null, previousCredential = null, previousVersion = null } = {}) {
  const candidateMode=candidateEnabled();
  if(candidateMode && mode!=="tenant")return null;
  if (!modes.has(mode) || !validUserId(verifiedUserId) ||
      ((previousCredential !== null || previousVersion !== null) &&
        (!isSessionCredential(previousCredential) || !validVersion(previousVersion))) ||
      typeof verifiedPasswordHash !== "string" || !verifiedPasswordHash || verifiedPasswordHash.length > 1024 ||
      (mode === "tenant" ? !validOrganizationId(organizationId) : organizationId !== null) ||
      (deviceInfo !== null && (typeof deviceInfo !== "string" || Buffer.byteLength(deviceInfo, "utf8") > 1024 || /[\u0000-\u001f\u007f]/.test(deviceInfo)))) return null;
  return transaction(pool, mode, async client => {
    const auth = await authority(client, verifiedUserId, organizationId, verifiedPasswordHash);
    if (!auth || (candidateMode && auth.role!=="Driver")) return null;
    if (previousCredential !== null) {
      // Only replace a session belonging to the freshly verified account.
      // A tenant may select another approved organization; mode cannot change.
      // The conditional UPDATE serializes concurrent rotation/logout. If issuance
      // subsequently fails, the enclosing transaction rolls back revocation.
      const scope = mode === "tenant" ? "organization_id IS NOT NULL AND membership_id IS NOT NULL" :
        "organization_id IS NULL AND membership_id IS NULL";
      const revoked = await client.query(`
        UPDATE public.user_sessions SET revoked_at=clock_timestamp(), revocation_reason='session_rotated'
        WHERE token_digest=$1 AND session_version=$2 AND user_id=$3
        AND credential_kind='opaque_v1' AND revoked_at IS NULL AND ${scope}`,
        [digestSessionCredential(previousCredential),previousVersion,verifiedUserId]);
      if (revoked.rowCount !== 1) return Object.freeze({ conflict: true });
    }
    const credential = generateSessionCredential();
    // Unique index conflict fails closed, never reuses an existing token or row.
    const { rows: [row] } = await client.query(`
      WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
      INSERT INTO public.user_sessions AS s
        (id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at,device_info)
      SELECT $1,$2,$3,$4,'opaque_v1',$5,$6,instant,instant,instant+INTERVAL '8 hours',$7 FROM tick
      RETURNING ${projection}`,
      [randomUUID(), verifiedUserId, organizationId, auth.membershipId, digestSessionCredential(credential), randomUUID(), deviceInfo]);
    if (!row) throw Error("Session issuance failed");
    return Object.freeze({ credential, session: publicSession(row, auth) });
  });
}

/** Only a caller performing a qualifying authorized interaction may set touch=true.
 * Session authority is checked under locks; business writes still require their own
 * transaction-scoped authorization/recheck during A4.3/A5. */
async function readOpaqueSession(pool, { mode, credential, touch = false, expectedVersion } = {}) {
  const candidateMode=candidateEnabled();
  if(candidateMode && mode!=="tenant")return null;
  if (!modes.has(mode) || !isSessionCredential(credential) || typeof touch !== "boolean" ||
      (expectedVersion !== undefined && !validVersion(expectedVersion))) return null;
  const digest = digestSessionCredential(credential);
  return transaction(pool, mode, async client => {
    const scope = mode === "tenant" ? "organization_id IS NOT NULL AND membership_id IS NOT NULL" :
      "organization_id IS NULL AND membership_id IS NULL";
    const { rows: [candidate] } = await client.query(`
      SELECT id,user_id,organization_id::text AS organization_id,membership_id::text AS membership_id${candidateMode?",session_version":""}
      FROM public.user_sessions WHERE token_digest=$1 AND credential_kind='opaque_v1' AND ${scope}`, [digest]);
    if (!candidate) return null;
    const auth = await authority(client, candidate.user_id, candidate.organization_id);
    if (!auth || auth.membershipId !== candidate.membership_id) return null;
    if(candidateMode && ((expectedVersion!==undefined && expectedVersion!==candidate.session_version) ||
      !await lockCandidateAssurance(client,{sid:candidate.id,version:candidate.session_version,digest,userId:candidate.user_id,
        organizationId:candidate.organization_id,membershipId:candidate.membership_id,role:auth.role})))return null;
    const { rowCount } = await client.query(`
      SELECT id FROM public.user_sessions
      WHERE id=$1 AND token_digest=$2 AND credential_kind='opaque_v1' AND user_id=$3
      AND organization_id IS NOT DISTINCT FROM $4::bigint AND membership_id IS NOT DISTINCT FROM $5::bigint
      AND ($6::uuid IS NULL OR session_version=$6) FOR UPDATE`,
      [candidate.id,digest,candidate.user_id,candidate.organization_id,candidate.membership_id,expectedVersion ?? null]);
    if (rowCount !== 1) return null;
    // Take DB time after waiting for row locks. Do not count rejected/expired requests as activity.
    const valid = "s.id=$1 AND s.revoked_at IS NULL AND s.created_at<=tick.instant AND s.last_activity_at<=tick.instant AND s.expires_at>tick.instant AND s.last_activity_at>tick.instant-INTERVAL '10 minutes'";
    const sql = touch
      ? `WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
         UPDATE public.user_sessions s SET last_activity_at=tick.instant FROM tick WHERE ${valid} RETURNING ${projection}`
      : `WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
         SELECT ${projection} FROM public.user_sessions s CROSS JOIN tick WHERE ${valid}`;
    const { rows: [row] } = await client.query(sql, [candidate.id]);
    return row ? publicSession(row, auth) : null;
  });
}

/** Single-session revocation. Caller must enforce request provenance and CSRF first.
 * Deliberately does not accept a user/session ID from an HTTP body. */
async function revokeOpaqueSession(pool, { mode, credential, expectedVersion } = {}) {
  if (!modes.has(mode) || !isSessionCredential(credential) || !validVersion(expectedVersion)) return false;
  return transaction(pool, mode, async client => {
    const scope = mode === "tenant" ? "organization_id IS NOT NULL AND membership_id IS NOT NULL" :
      "organization_id IS NULL AND membership_id IS NULL";
    const result = await client.query(`
      UPDATE public.user_sessions SET revoked_at=clock_timestamp(), revocation_reason='user_logout'
      WHERE token_digest=$1 AND session_version=$2 AND credential_kind='opaque_v1'
      AND revoked_at IS NULL AND ${scope}`, [digestSessionCredential(credential),expectedVersion]);
    return result.rowCount === 1;
  });
}
/** Stale-cookie recovery is deliberately independent of account authorization.
 * An otherwise active session is not stale just because a role or membership
 * check fails. Do not revoke or clear an active credential in this flow. */
async function isOpaqueCredentialStale(pool, { mode, credential } = {}) {
  if (!modes.has(mode) || !isSessionCredential(credential)) return false;
  return transaction(pool, mode, async client => {
    const { rows: [row] } = await client.query(
      "SELECT id FROM public.user_sessions WHERE token_digest=$1 AND credential_kind='opaque_v1' FOR UPDATE",
      [digestSessionCredential(credential)]
    );
    if (!row) return true;
    // Time must be sampled after the lock, not before a concurrent activity update.
    // Check all opaque rows, including a different mode, to avoid clearing a live cookie.
    const { rows: [state] } = await client.query(`
      WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS instant)
      SELECT (s.revoked_at IS NOT NULL OR s.expires_at<=tick.instant
        OR s.last_activity_at<=tick.instant-INTERVAL '10 minutes') AS stale
      FROM public.user_sessions s CROSS JOIN tick WHERE s.id=$1`, [row.id]);
    return state?.stale === true;
  });
}
module.exports = { issueOpaqueSession, readOpaqueSession, revokeOpaqueSession, isOpaqueCredentialStale };

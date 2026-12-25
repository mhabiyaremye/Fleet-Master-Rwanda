
"use strict";
const { candidateEnabled } = require("../config/privileged-mfa-candidate.js");

const jwt = require("jsonwebtoken");
const pool = require("../config/database.js");

// PostgreSQL users.id uses a signed 32-bit integer.
const MAX_USER_ID = 2_147_483_647;

async function authenticateUser(req, res, next) {
  if(candidateEnabled())return res.status(401).json({success:false,message:"Invalid session token"});
  const authHeaders = req.headers.authorization;

  if (!authHeaders) {
    return res.status(401).json({
      success: false,
      message: "Authentication token required",
    });
  }

  const parts = authHeaders.split(" ");
  const token = parts[1];

  if (parts.length !== 2 || parts[0] !== "Bearer" || !token) {
    return res.status(401).json({
      success: false,
      message: "Authentication token is not valid",
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });

    // Validate the user identity against the PostgreSQL integer range.
    const userId = decoded?.userId;

    const validUserId =
      (
        typeof userId === "number" ||
        (
          typeof userId === "string" &&
          /^[1-9]\d*$/.test(userId) &&
          String(Number(userId)) === userId
        )
      ) &&
      Number.isSafeInteger(Number(userId)) &&
      Number(userId) > 0 &&
      Number(userId) <= MAX_USER_ID;

    // Validate the session identifier before querying PostgreSQL.
    const validSessionId =
      typeof decoded?.sid === "string" &&
      decoded.sid.length === 36 &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        decoded.sid
      );

    if (
      decoded.aud === "fleet-master-tenant" ||
      decoded.organizationId !== undefined ||
      !validUserId ||
      !validSessionId ||
      !Number.isSafeInteger(decoded.exp)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid session token",
      });
    }
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }

  try {
    // Verify that this particular login session remains active.
    const sessionResult = await pool.query(
      `SELECT id, user_id
       FROM public.user_sessions
       WHERE id = $1
       AND user_id = $2
       AND to_jsonb(user_sessions)->>'organization_id' IS NULL
       AND to_jsonb(user_sessions)->>'membership_id' IS NULL
       AND COALESCE(to_jsonb(user_sessions)->>'credential_kind','legacy_jwt') = 'legacy_jwt'
       AND revoked_at IS NULL
       AND expires_at > NOW()
       AND last_activity_at > NOW() - INTERVAL '10 minutes'`,
      [decoded.sid, decoded.userId],
    );

    if (sessionResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Session expired or revoked. Please log in again.",
      });
    }

    // Update activity without writing to the database on every request.
    await pool.query(
      `UPDATE public.user_sessions
       SET last_activity_at = NOW()
       WHERE id = $1 AND user_id = $2
       AND COALESCE(to_jsonb(user_sessions)->>'credential_kind','legacy_jwt') = 'legacy_jwt'
       AND to_jsonb(user_sessions)->>'organization_id' IS NULL
       AND to_jsonb(user_sessions)->>'membership_id' IS NULL
       AND revoked_at IS NULL AND expires_at > NOW()
       AND last_activity_at > NOW() - INTERVAL '10 minutes'
       AND last_activity_at < NOW() - INTERVAL '1 minute'`,
      [decoded.sid, decoded.userId],
    );

    // Retrieve the user's current account status and role.
    const result = await pool.query(
      "SELECT role, status FROM public.users WHERE id = $1",
      [decoded.userId],
    );

    const user = result.rows[0];

    if (!user || user.status !== "approved") {
      return res.status(401).json({
        success: false,
        message: "Account is not authorized",
      });
    }

    req.user = {
      ...decoded,
      role: user.role,
    };

    return next();
  } catch {
    // Do not expose raw database errors or authentication credentials.
    console.error("Authentication verification failed: unexpected error");

    return res.status(500).json({
      success: false,
      message: "Unable to authenticate request",
    });
  }
}

function authorizeRoles(...allowedRoles) {
  return function (req, res, next) {
    if(candidateEnabled())return res.status(403).json({success:false,message:"Access is not permitted"});
    const role = req.user && req.user.role;

    if (!role || !allowedRoles.includes(role)) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this resource",
      });
    }

    return next();
  };
}

module.exports = {
  authenticateUser,
  authorizeRoles,
};

"use strict";

const express = require("express");
const { login } = require("./auth.service.js");
const { authenticateUser } = require("../../middleware/authentication.js");
const pool = require("../../config/database.js");

const router = express.Router();

router.post("/login", async function (req, res) {
  res.set("Cache-Control", "no-store");

  try {
    const result = await login({
      email: req.body?.email,
      password: req.body?.password,
      deviceInfo: req.get("user-agent"),
    });

    return res.status(result.status).json(result.body);
  } catch {
    // Do not log submitted credentials, tokens, or raw database errors.
    console.error("Login failed: unexpected authentication error");

    return res.status(500).json({
      success: false,
      code: "LOGIN_FAILED",
      message: "Unable to complete login",
    });
  }
});

// Return only the signed-in employee's display profile, never caller-selected identities.
router.get("/auth/me",
  (req, res, next) => { res.set("Cache-Control", "no-store"); next(); },
  authenticateUser,
  async (req, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT firstname, lastname, role FROM public.users WHERE id = $1 AND status = 'approved'",
        [req.user.userId],
      );
      if (!rows[0]) return res.status(401).json({ success: false, message: "Account is not authorized" });
      return res.json({ success: true, profile: rows[0] });
    } catch {
      console.error("Profile lookup failed: unexpected database error");
      return res.status(500).json({ success: false, message: "Unable to load account profile" });
    }
  },
);

// Revoke only the authenticated session, never a caller-supplied identity.
router.post("/logout",
  (req, res, next) => { res.set("Cache-Control", "no-store"); next(); },
  authenticateUser,
  async (req, res) => {
    try {
      await pool.query(
        `UPDATE public.user_sessions
         SET revoked_at = NOW(), revocation_reason = 'user_logout'
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
         AND COALESCE(to_jsonb(user_sessions)->>'credential_kind','legacy_jwt') = 'legacy_jwt'
         AND to_jsonb(user_sessions)->>'organization_id' IS NULL
         AND to_jsonb(user_sessions)->>'membership_id' IS NULL`,
        [req.user.sid, req.user.userId],
      );
      return res.status(204).end();
    } catch {
      console.error("Logout failed: unexpected session error");
      return res.status(500).json({ success: false, code: "LOGOUT_FAILED", message: "Unable to revoke session" });
    }
  },
);

module.exports = router;

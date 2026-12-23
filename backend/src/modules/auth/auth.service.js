"use strict";
const { candidateEnabled } = require("../../config/privileged-mfa-candidate.js");

const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../../config/database.js");

const MAX_EMAIL_BYTES = 254;
const MAX_PASSWORD_BYTES = 1024;
const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;

// Match the cost used by the existing integration fixtures. Review
// actual stored bcrypt cost factors before production rollout.
const LEGACY_BCRYPT_COST = 10;
const CURRENT_BCRYPT_COST = 12;

const legacyDummyPasswordHash = bcrypt.hashSync(
  randomUUID(),
  LEGACY_BCRYPT_COST,
);

const currentDummyPasswordHash = bcrypt.hashSync(
  randomUUID(),
  CURRENT_BCRYPT_COST,
);

function invalidInput() {
  return {
    status: 400,
    body: {
      success: false,
      code: "INVALID_LOGIN_INPUT",
      message: "Invalid login credentials",
    },
  };
}

function invalidCredentials() {
  return {
    status: 401,
    body: {
      success: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password",
    },
  };
}
async function verifyLoginPassword(password, user) {
  const storedHash = user?.password;

  const storedCost = storedHash
    ? bcrypt.getRounds(storedHash)
    : null;

  const usesLegacyCost =
    storedCost === LEGACY_BCRYPT_COST;

  const usesCurrentCost =
    storedCost === CURRENT_BCRYPT_COST;

  const legacyPasswordMatches = await bcrypt.compare(
    password,
    usesLegacyCost
      ? storedHash
      : legacyDummyPasswordHash,
  );

  const currentPasswordMatches = await bcrypt.compare(
    password,
    usesCurrentCost
      ? storedHash
      : currentDummyPasswordHash,
  );

  if (!user) {
    return false;
  }

  if (usesLegacyCost) {
    return legacyPasswordMatches;
  }

  if (usesCurrentCost) {
    return currentPasswordMatches;
  }

  // Preserve compatibility with accounts using other cost factors.
  return bcrypt.compare(password, storedHash);
}
async function verifyCredentials({ email, password } = {}) {
  if (typeof email !== "string" || typeof password !== "string") {
    return invalidInput();
  }

  // Only trim ordinary surrounding spaces, matching PostgreSQL BTRIM.
  // SQL LOWER applies the same database collation to both operands.
  if (Buffer.byteLength(email, "utf8") > 1024) {
    return invalidInput();
  }

  const normalizedEmail = email.replace(/^ +| +$/g, "");

  if (
    Buffer.byteLength(normalizedEmail, "utf8") > MAX_EMAIL_BYTES ||
    /\s/.test(normalizedEmail) ||
    !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(normalizedEmail) ||
    password.length === 0 ||
    Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES
  ) {
    return invalidInput();
  }

  const result = await pool.query(
    `SELECT id, password, status, role
     FROM public.users
     WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1::text))
     LIMIT 2`,
    [normalizedEmail],
  );

 // Fail closed on ambiguous identity even before migration 0004 is applied.
const user = result.rows.length === 1
  ? result.rows[0]
  : null;

const passwordMatches = candidateEnabled()
  ? await require("./password-recovery.cjs").verifyCandidatePassword(password,user?.password)
  : await verifyLoginPassword(password,user);

  if (!user || !passwordMatches || user.status !== "approved") {
    return invalidCredentials();
  }

  return {user};
}
async function login({email,password,deviceInfo}={}) {
  if(candidateEnabled())return invalidCredentials();
  const verified=await verifyCredentials({email,password});
  if(!verified.user)return verified;
  const {user}=verified;
  const sessionId = randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = new Date(issuedAt * 1000 + SESSION_LIFETIME_MS);

  // Sign first so a signing failure does not leave an unused session row.
  const token = jwt.sign(
    { userId: user.id, sid: sessionId, iat: issuedAt },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "8h" },
  );

  await pool.query(
    `INSERT INTO public.user_sessions (id, user_id, expires_at, device_info)
     VALUES ($1, $2, $3, $4)`,
    [sessionId, user.id, expiresAt, deviceInfo || null],
  );

  return {
    status: 200,
    body: {
      success: true,
      message: "Log in successful",
      token,
      role: user.role,
    },
  };
}

module.exports = { login, verifyCredentials, invalidCredentials, invalidInput };
"use strict";

const { randomBytes, createHash } = require("node:crypto");

const SESSION_CREDENTIAL_BYTES = 32;
const SESSION_CREDENTIAL_LENGTH = 43;

/** Generate an opaque credential independent of user, role and organization. */
function generateSessionCredential() {
  return randomBytes(SESSION_CREDENTIAL_BYTES).toString("base64url");
}

/** Buffer's decoder is permissive: require the exact canonical representation. */
function isSessionCredential(value) {
  if (
    typeof value !== "string" ||
    value.length !== SESSION_CREDENTIAL_LENGTH ||
    !/^[A-Za-z0-9_-]{43}$/.test(value)
  ) {
    return false;
  }
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === SESSION_CREDENTIAL_BYTES &&
    decoded.toString("base64url") === value;
}

/** Hash the canonical ASCII token. Only the digest may be persisted. */
function digestSessionCredential(value) {
  if (!isSessionCredential(value)) {
    throw new TypeError("Invalid session credential");
  }
  return createHash("sha256").update(value, "ascii").digest();
}

module.exports = {
  SESSION_CREDENTIAL_BYTES,
  SESSION_CREDENTIAL_LENGTH,
  generateSessionCredential,
  isSessionCredential,
  digestSessionCredential,
};

"use strict";
const { isSessionCredential } = require("./session-credential.js");

const SESSION_COOKIE_NAME = "__Host-fmr_session";
const MAX_SESSION_AGE_SECONDS = 8 * 60 * 60;
const ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Lax";

function serializeSessionCookie(credential, maxAgeSeconds) {
  if (!isSessionCredential(credential)) throw new TypeError("Invalid session credential");
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1 ||
      maxAgeSeconds > MAX_SESSION_AGE_SECONDS) {
    throw new TypeError("Invalid session cookie lifetime");
  }
  return SESSION_COOKIE_NAME + "=" + credential + "; Max-Age=" + maxAgeSeconds + "; " + ATTRIBUTES;
}

function clearSessionCookie() {
  return SESSION_COOKIE_NAME + "=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; " + ATTRIBUTES;
}

/** Reject ambiguity instead of choosing between duplicate authentication cookies. */
function readSessionCookie(header) {
  if (typeof header !== "string" || header.length > 16384 || /[\r\n\0]/.test(header)) return null;
  let found = false;
  let credential = null;
  for (const part of header.split(";")) {
    const pair = part.trim();
    const equals = pair.indexOf("=");
    const name = (equals < 0 ? pair : pair.slice(0, equals)).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    if (found || equals < 0) return null;
    found = true;
    credential = pair.slice(equals + 1);
    if (!isSessionCredential(credential)) return null;
  }
  return credential;
}

module.exports = { SESSION_COOKIE_NAME, MAX_SESSION_AGE_SECONDS, serializeSessionCookie, clearSessionCookie, readSessionCookie };

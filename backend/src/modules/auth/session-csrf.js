"use strict";
const { createHmac, timingSafeEqual } = require("node:crypto");
const { isSessionCredential } = require("./session-credential.js");

function isCanonicalHttpsOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch { return false; }
}

/** Compare to trusted configuration, never to Host or forwarded headers. */
function hasTrustedRequestOrigin({ origin, referer, expectedOrigin } = {}) {
  if (!isCanonicalHttpsOrigin(expectedOrigin)) return false;
  // An explicitly invalid Origin must never be rescued by Referer.
  if (origin !== undefined) return origin === expectedOrigin;
  if (typeof referer !== "string" || referer !== referer.trim() ||
      /[\u0000-\u0020\u007f\\]/.test(referer) || !referer.startsWith("https://")) return false;
  try {
    const url = new URL(referer);
    return !url.username && !url.password && !url.hash && url.origin === expectedOrigin;
  } catch { return false; }
}

function deriveCsrfToken(credential, secret) {
  if (!isSessionCredential(credential)) throw new TypeError("Invalid session credential");
  if (!Buffer.isBuffer(secret) || secret.length !== 32) throw new TypeError("Invalid CSRF key");
  return createHmac("sha256", secret)
    .update("fmr:csrf:v1\0", "ascii")
    .update(credential, "ascii")
    .digest("base64url");
}

function verifyCsrfToken(token, credential, secret) {
  if (!isSessionCredential(token) || !isSessionCredential(credential) ||
      !Buffer.isBuffer(secret) || secret.length !== 32) return false;
  const expected = deriveCsrfToken(credential, secret);
  return timingSafeEqual(Buffer.from(token, "ascii"), Buffer.from(expected, "ascii"));
}
module.exports = { isCanonicalHttpsOrigin, hasTrustedRequestOrigin, deriveCsrfToken, verifyCsrfToken };

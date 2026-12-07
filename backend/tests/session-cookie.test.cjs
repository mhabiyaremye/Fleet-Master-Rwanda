"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { serializeSessionCookie, clearSessionCookie, readSessionCookie } = require("../src/modules/auth/session-cookie.js");
const credential = Buffer.alloc(32, 7).toString("base64url");

test("session cookie has exactly the required host-only security attributes", () => {
  const header = serializeSessionCookie(credential, 28800);
  assert.equal(header, "__Host-fmr_session=" + credential + "; Max-Age=28800; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.doesNotMatch(header, /(?:^|;)\s*Domain=/i);
});
test("cookie lifetime is bounded and header injection rejected", () => {
  for (const seconds of [undefined, null, 0, -1, 28801, 1.5, "60", Infinity, NaN]) {
    assert.throws(() => serializeSessionCookie(credential, seconds), /Invalid session cookie lifetime/);
  }
  for (const value of [null, "", credential+"\r\nX: bad", credential+"; Domain=evil.test"]) {
    assert.throws(() => serializeSessionCookie(value, 60), /Invalid session credential/);
  }
});
test("clearing uses the same host-only name and path, expired immediately", () => {
  assert.equal(clearSessionCookie(), "__Host-fmr_session=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure; HttpOnly; SameSite=Lax");
});
test("parser reads a canonical credential among unrelated cookies", () => {
  assert.equal(readSessionCookie("other=x; __Host-fmr_staging=separate; __Host-fmr_session="+credential+"; x=y"), credential);
});
test("parser fails closed on duplicates, malformed and noncanonical credentials", () => {
  const pair = "__Host-fmr_session="+credential;
  for (const value of [undefined, [], "", "other=x", "__Host-fmr_session", "__Host-fmr_session=", pair+"; "+pair,
    pair+"; __Host-fmr_session", "__Host-fmr_session=bad; "+pair, pair+"; __Host-fmr_session=bad",
    pair+"\r\n", "__Host-fmr_session=\""+credential+"\"", "__Host-fmr_session=%"+credential,
    "x".repeat(16385), "__Host-fmr_session="+credential.slice(0,-1)+"B"]) {
    assert.equal(readSessionCookie(value), null);
  }
});

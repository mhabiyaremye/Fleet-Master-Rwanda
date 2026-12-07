"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isCanonicalHttpsOrigin, hasTrustedRequestOrigin, deriveCsrfToken, verifyCsrfToken } = require("../src/modules/auth/session-csrf.js");
const expectedOrigin = "https://fleet.example.test";
const key = Buffer.alloc(32, 9);
const a = Buffer.alloc(32, 1).toString("base64url");
const b = Buffer.alloc(32, 2).toString("base64url");

test("trusted origin configuration is canonical HTTPS only", () => {
  assert.equal(isCanonicalHttpsOrigin(expectedOrigin), true);
  for (const value of [null, "http://fleet.example.test", expectedOrigin+"/", expectedOrigin+":443", expectedOrigin+"/path", "https://user@fleet.example.test"]) {
    assert.equal(isCanonicalHttpsOrigin(value), false);
  }
});
test("explicit matching Origin succeeds; explicit bad Origin cannot use fallback", () => {
  assert.equal(hasTrustedRequestOrigin({ origin: expectedOrigin, expectedOrigin }), true);
  for (const origin of [null, "", "null", "https://evil.test", expectedOrigin+".evil.test", expectedOrigin+"/", [expectedOrigin], expectedOrigin+", https://evil.test"]) {
    assert.equal(hasTrustedRequestOrigin({ origin, referer:expectedOrigin+"/login", expectedOrigin }), false);
  }
});
test("Referer fallback is allowed only for exact trusted origin when Origin absent", () => {
  assert.equal(hasTrustedRequestOrigin({ referer:expectedOrigin+"/login?next=home", expectedOrigin }), true);
  for (const referer of [undefined, null, [], "null", "http://fleet.example.test", "https://other.example.test/path", expectedOrigin+".evil.test",
    "https://fleet.example.test@evil.test", "https://user@fleet.example.test", expectedOrigin+"\\@evil.test", expectedOrigin+"#fragment", " "+expectedOrigin]) {
    assert.equal(hasTrustedRequestOrigin({ referer, expectedOrigin }), false);
  }
  assert.equal(hasTrustedRequestOrigin({ origin:"http://fleet.example.test", expectedOrigin:"http://fleet.example.test" }), false);
});
test("CSRF token is deterministic, session bound and key bound", () => {
  const token = deriveCsrfToken(a,key);
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(verifyCsrfToken(token,a,key),true);
  assert.equal(deriveCsrfToken(a,key),token);
  assert.equal(verifyCsrfToken(token,b,key),false);
  assert.equal(verifyCsrfToken(token,a,Buffer.alloc(32,8)),false);
  assert.notEqual(token,a);
});
test("invalid CSRF data fails closed without echoing credentials", () => {
  for (const token of [undefined,null,[], "",a+"=", "x".repeat(43)]) assert.equal(verifyCsrfToken(token,a,key),false);
  assert.equal(verifyCsrfToken(deriveCsrfToken(a,key),null,key),false);
  assert.equal(verifyCsrfToken(deriveCsrfToken(a,key),a,Buffer.alloc(31)),false);
  assert.throws(()=>deriveCsrfToken(a,"secret"),/Invalid CSRF key/);
  assert.throws(()=>deriveCsrfToken("invalid",key),/Invalid session credential/);
});

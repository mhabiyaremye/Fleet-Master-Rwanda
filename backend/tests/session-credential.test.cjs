"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const {
  SESSION_CREDENTIAL_BYTES,
  SESSION_CREDENTIAL_LENGTH,
  generateSessionCredential,
  isSessionCredential,
  digestSessionCredential,
} = require("../src/modules/auth/session-credential.js");

test("credential is canonical base64url encoding of exactly 32 bytes", () => {
  assert.equal(SESSION_CREDENTIAL_BYTES, 32);
  assert.equal(SESSION_CREDENTIAL_LENGTH, 43);
  const value = generateSessionCredential();
  assert.equal(value.length, 43);
  assert.match(value, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(value, "base64url").length, 32);
  assert.equal(Buffer.from(value, "base64url").toString("base64url"), value);
  assert.equal(isSessionCredential(value), true);
});

test("independent generation yields distinct credentials in a 4096 sample", () => {
  const seen = new Set();
  for (let i = 0; i < 4096; i++) {
    const value = generateSessionCredential();
    assert.equal(isSessionCredential(value), true);
    // Do not include credentials in assertion error output.
    assert.equal(seen.has(value), false, "Unexpected duplicate credential");
    seen.add(value);
  }
  assert.equal(seen.size, 4096);
});

test("validation rejects malformed inputs and noncanonical trailing bits", () => {
  const canonical = Buffer.alloc(32).toString("base64url");
  const alias = canonical.slice(0, -1) + "B";
  assert.equal(Buffer.from(alias, "base64url").equals(Buffer.alloc(32)), true);
  for (const invalid of [
    undefined, null, 42, {}, [], Buffer.alloc(32), "", "a".repeat(42),
    "a".repeat(44), canonical + "=", canonical + "\n", " " + canonical,
    "+" + canonical.slice(1), "/" + canonical.slice(1),
    "é" + canonical.slice(1), alias,
  ]) {
    assert.equal(isSessionCredential(invalid), false);
    assert.throws(() => digestSessionCredential(invalid), {
      name: "TypeError", message: "Invalid session credential",
    });
  }
});

test("digest hashes the canonical token to 32 raw SHA-256 bytes", () => {
  const value = Buffer.alloc(32, 1).toString("base64url");
  const digest = digestSessionCredential(value);
  assert.equal(Buffer.isBuffer(digest), true);
  assert.equal(digest.length, 32);
  assert.deepEqual(digest, createHash("sha256").update(value, "ascii").digest());
  assert.deepEqual(digestSessionCredential(value), digest);
  assert.notDeepEqual(digest, digestSessionCredential(Buffer.alloc(32, 2).toString("base64url")));
});

test("presenting an encoded digest does not reproduce the stored digest", () => {
  const value = Buffer.alloc(32, 7).toString("base64url");
  const digest = digestSessionCredential(value);
  assert.equal(digestSessionCredential(digest.toString("base64url")).equals(digest), false);
});

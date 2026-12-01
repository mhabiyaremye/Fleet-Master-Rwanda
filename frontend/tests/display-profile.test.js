import assert from "node:assert/strict";
import { test } from "node:test";
import { readDisplayProfile } from "../src/services/display-profile.js";

test("registered profile preserves names and maps the administrator display role", () => {
  assert.deepEqual(readDisplayProfile({ success: true, profile: { firstname: " Alex ", lastname: "Morgan", role: "admin" } }), { name: "Alex Morgan", role: "Administrator" });
});
test("legacy accounts without names display an explicit fallback", () => {
  assert.deepEqual(readDisplayProfile({ success: true, profile: { firstname: null, lastname: "", role: "Fleet Manager" } }), { name: "Name not recorded", role: "Fleet Manager" });
});
test("invalid profile responses cannot supply fake display names or roles", () => {
  for (const value of [null, {}, { success: false }, { success: true, profile: { firstname: {}, role: "admin" } }, { success: true, profile: { firstname: "Test", role: "superuser" } }]) {
    assert.equal(readDisplayProfile(value), null);
  }
});

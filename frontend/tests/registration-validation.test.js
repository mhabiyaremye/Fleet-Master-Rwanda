import assert from "node:assert/strict";
import { test } from "node:test";
import { validateRegistration } from "../src/features/auth/registration/registration-validation.js";
const valid = { firstname: "Test", lastname: "User", employeeId: "001-A", email: "test@example.com", gender: "Male", password: "example-password", confirmation: "example-password" };
test("valid registration preserves text employee identifiers", () => { assert.equal(validateRegistration(valid), ""); });
test("blank required fields and invalid gender are rejected", () => {
  assert.ok(validateRegistration({ ...valid, employeeId: " " }));
  assert.ok(validateRegistration({ ...valid, gender: "" }));
});
test("short and mismatched passwords are rejected", () => {
  assert.ok(validateRegistration({ ...valid, password: "short", confirmation: "short" }));
  assert.ok(validateRegistration({ ...valid, confirmation: "different" }));
});
test("bcrypt byte limit is checked for multibyte passwords", () => {
  const password = "é".repeat(37);
  assert.ok(validateRegistration({ ...valid, password, confirmation: password }));
});

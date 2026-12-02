import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveLoginDestination } from "../src/features/auth/login/login-response.js";

test("supported login roles navigate to implemented dashboards", () => {
  assert.equal(resolveLoginDestination({ success: true, token: "test", role: "admin" }), "/admin");
  assert.equal(resolveLoginDestination({ success: true, token: "test", role: "Fleet Manager" }), "/fleet-manager");
  assert.equal(resolveLoginDestination({ success: true, token: "test", role: "Driver" }), "/driver");
  assert.equal(resolveLoginDestination({ success: true, token: "test", role: "Finance Manager" }), "/finance-manager");
});
test("unsupported roles never navigate to missing or arbitrary routes", () => {
  for (const role of ["/admin", "__proto__", null]) {
    assert.equal(resolveLoginDestination({ success: true, token: "test", role }), null);
  }
});
test("malformed or unsuccessful login responses cannot select a dashboard", () => {
  for (const data of [null, {}, { success: false, token: "test", role: "admin" }, { success: true, token: " ", role: "admin" }, { success: true, token: 42, role: "admin" }]) {
    assert.equal(resolveLoginDestination(data), null);
  }
});

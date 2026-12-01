import assert from "node:assert/strict";
import { test } from "node:test";
import { readVehicleListResponse } from "../src/features/fleet/vehicles/vehicle-list-response.js";
import { describeVehicleStatus } from "../src/features/fleet/vehicles/vehicle-status.js";
const response = (data, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => data });

test("successful list response preserves genuinely empty and populated arrays", async () => {
  const vehicles = [{ vehicle_id: 1, status: "available" }];
  for (const list of [[], vehicles]) {
    assert.deepEqual(await readVehicleListResponse(response({ success: true, vehicles: list })), { ok: true, vehicles: list });
  }
});
test("failed or malformed responses never become successful empty lists", async () => {
  for (const result of [
    response({}, 401), response({}, 403), response({ success: true, vehicles: [] }, 500),
    response({ success: false, vehicles: [] }), response({ success: true }),
    response({ success: true, vehicles: [null] }), response({ success: true, vehicles: [{ vehicle_id: -1, status: "available" }] }),
  ]) {
    assert.equal((await readVehicleListResponse(result)).ok, false);
  }
});
test("vehicle status mapping uses explicit semantics with safe fallback", () => {
  for (const [status, variant] of [["available", "success"], ["in use", "info"], ["maintenance", "warning"], ["out of service", "danger"], ["__proto__", "neutral"]]) {
    assert.equal(describeVehicleStatus(status).variant, variant);
  }
});

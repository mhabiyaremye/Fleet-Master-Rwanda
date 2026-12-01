import assert from "node:assert/strict";
import { test } from "node:test";
import { validateVehicleRegistration, readVehicleCreationResponse } from "../src/features/fleet/vehicles/vehicle-registration.js";
const valid = { plateNumber: " RAD 123 A ", make: "Toyota", model: "Rush", year: "2022", currentOdometer: "0" };
test("valid registration trims text and preserves a zero odometer", () => {
  assert.deepEqual(validateVehicleRegistration(valid, 2026), { ok: true, payload: { plate_number: "RAD 123 A", make: "Toyota", model: "Rush", year: 2022, current_odometer: 0 } });
});
test("registration matches actual schema text limits", () => {
  for (const patch of [{ make: " " }, { model: "x".repeat(21) }, { plateNumber: "A\u0000B" }]) {
    assert.equal(validateVehicleRegistration({ ...valid, ...patch }, 2026).ok, false);
  }
});
test("invalid year or odometer values are rejected", () => {
  for (const patch of [{ year: "1979" }, { year: "2028" }, { year: "2e3" }, { currentOdometer: "" }, { currentOdometer: "-1" }, { currentOdometer: "1.5" }, { currentOdometer: "2147483648" }]) {
    assert.equal(validateVehicleRegistration({ ...valid, ...patch }, 2026).ok, false);
  }
});
const response = (data, status = 201) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
test("creation requires a successful response and usable vehicle record", async () => {
  const vehicle = { vehicle_id: 1, plate_number: "RAD 123 A", status: "available" };
  assert.deepEqual(await readVehicleCreationResponse(response({ success: true, vehicle })), { ok: true, vehicle });
  for (const result of [response({}, 409), response({}, 403), response({ success: true, vehicle }, 500), response({ success: true }), response({ success: false, vehicle })]) {
    assert.equal((await readVehicleCreationResponse(result)).ok, false);
  }
});

test("conflicts and uncertain registration outcomes require reconciliation", async () => {
  for (const result of [response({}, 409), response({}, 500), response({ success: true })]) {
    assert.equal((await readVehicleCreationResponse(result)).requiresRefresh, true);
  }
  for (const status of [400, 401, 403]) {
    assert.notEqual((await readVehicleCreationResponse(response({}, status))).requiresRefresh, true);
  }
});

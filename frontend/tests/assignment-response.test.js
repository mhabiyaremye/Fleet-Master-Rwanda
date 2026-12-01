import assert from "node:assert/strict";
import { test } from "node:test";
import { readApprovedDrivers, readAssignmentResponse } from "../src/features/fleet/vehicles/assignment-response.js";
const response = (data, ok = true) => ({ ok, json: async () => data });
test("approved driver list requires a valid successful payload", async () => {
  const employees = [{ employee_id: "001-A", firstname: "Test", lastname: "Driver" }];
  assert.deepEqual(await readApprovedDrivers(response({ success: true, employees })), employees);
  assert.deepEqual(await readApprovedDrivers(response({ success: true, employees: [] })), []);
  for (const data of [{ success: false, employees }, { success: true, employees: [null] }, { success: true, employees: [{ employee_id: 1 }] }]) await assert.rejects(readApprovedDrivers(response(data)));
});
test("assignment and unassignment require the expected vehicle, driver and status", async () => {
  for (const [employeeId, status] of [["001-A", "in use"], [null, "available"]]) {
    const vehicle = { vehicle_id: 1, assigned_driver_id: employeeId, status };
    assert.deepEqual(await readAssignmentResponse(response({ success: true, vehicle }), 1, employeeId), vehicle);
    await assert.rejects(readAssignmentResponse(response({ success: true, vehicle }), 2, employeeId));
    await assert.rejects(readAssignmentResponse(response({ success: true, vehicle }, false), 1, employeeId));
    await assert.rejects(readAssignmentResponse(response({ success: true, vehicle: { ...vehicle, status: "maintenance" } }), 1, employeeId));
  }
});

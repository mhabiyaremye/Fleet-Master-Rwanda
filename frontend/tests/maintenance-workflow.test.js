import assert from "node:assert/strict";
import { test } from "node:test";
import { maintenanceActions, validateMaintenanceStart, readMaintenanceHistory, readMaintenanceMutation } from "../src/features/fleet/maintenance/maintenance-workflow.js";
const vehicle = { vehicle_id: 1, status: "available", current_odometer: 50, assigned_driver_id: null };
const record = { maintenance_id: 1, vehicle_id: 1, status: "in progress", odometer_reading: 50, created_at: "2026-12-01T10:00:00Z", ready_confirmed_at: null };
const fields = { type: "Repair", description: "Service", date: "2026-12-01", odometer: "50", cost: "" };
const response = (data, ok = true) => ({ ok, json: async () => data });
test("maintenance start validates odometer, real date and exact decimal cost", () => {
  assert.equal(validateMaintenanceStart(fields, vehicle).payload.cost, "0");
  for (const patch of [{ odometer: "49" }, { odometer: "" }, { date: "2026-02-30" }, { cost: "-1" }, { cost: "1.234" }, { cost: "1e3" }]) assert.equal(validateMaintenanceStart({ ...fields, ...patch }, vehicle).ok, false);
  assert.equal(validateMaintenanceStart(fields, { ...vehicle, status: "maintenance" }).ok, false);
});
test("maintenance transitions use latest noncancelled record by creation time", () => {
  assert.equal(maintenanceActions(vehicle, []).canStart, true);
  const servicing = { ...vehicle, status: "maintenance" };
  assert.deepEqual(maintenanceActions(servicing, [record]), { canStart: false, completeId: 1, readyId: null });
  const completed = { ...record, status: "completed" };
  const newer = { ...completed, maintenance_id: 2, created_at: "2026-12-01T11:00:00Z" };
  assert.equal(maintenanceActions(servicing, [completed, newer]).readyId, 2);
  assert.equal(maintenanceActions(servicing, [completed, { ...newer, status: "cancelled" }]).readyId, 1);
  assert.equal(maintenanceActions(servicing, [completed, { ...newer, status: "in progress" }]).readyId, null);
  assert.equal(maintenanceActions(vehicle, [completed]).readyId, null);
});
test("history refuses failed and cross-vehicle responses", async () => {
  assert.deepEqual(await readMaintenanceHistory(response({ success: true, maintenance_records: [] }), 1), []);
  assert.deepEqual(await readMaintenanceHistory(response({ success: true, maintenance_records: [record] }), 1), [record]);
  await assert.rejects(readMaintenanceHistory(response({ success: true, maintenance_records: [record] }), 2));
  await assert.rejects(readMaintenanceHistory(response({ success: false, maintenance_records: [] }), 1));
});
test("mutation response requires expected record and readiness vehicle", async () => {
  const started = { success: true, maintenance: record };
  assert.deepEqual(await readMaintenanceMutation(response(started), "start", 1), started);
  const ready = { success: true, maintenance: { ...record, status: "completed", ready_confirmed_at: "2026-12-01T11:00:00Z" }, vehicle: { vehicle_id: 1, status: "available" } };
  assert.deepEqual(await readMaintenanceMutation(response(ready), "ready", 1, 1), ready);
  await assert.rejects(readMaintenanceMutation(response(ready), "ready", 1, 2));
  await assert.rejects(readMaintenanceMutation(response({ ...ready, vehicle: { vehicle_id: 1, status: "maintenance" } }), "ready", 1, 1));
  await assert.rejects(readMaintenanceMutation(response(started, false), "start", 1));
});

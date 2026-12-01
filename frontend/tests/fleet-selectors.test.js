import assert from "node:assert/strict";
import { test } from "node:test";
import { countFleetStatuses, filterFleetVehicles } from "../src/features/fleet/vehicles/fleet-selectors.js";

const fleet = Object.freeze([
  Object.freeze({ vehicle_id: 1, plate_number: "RAD 001 A", make: "Toyota", model: "Rush", status: "available", year: 2022 }),
  Object.freeze({ vehicle_id: 2, plate_number: "RAD 002 A", make: "Toyota", model: "RAV4", firstname: "Test", lastname: "Driver", status: "in use" }),
  Object.freeze({ vehicle_id: 3, plate_number: "RAD 003 A", status: "maintenance" }),
  Object.freeze({ vehicle_id: 4, plate_number: "RAD 004 A", status: "out of service" }),
  Object.freeze({ vehicle_id: 5, plate_number: "RAD 005 A", status: "unknown" }),
]);

test("fleet statistics count recognized statuses without inventing a category", () => {
  assert.deepEqual(countFleetStatuses(fleet), { availableVehicles: 1, vehiclesInuse: 1, vehiclesOutofService: 1, vehiclesInmaintenance: 1 });
  assert.deepEqual(countFleetStatuses([]), { availableVehicles: 0, vehiclesInuse: 0, vehiclesOutofService: 0, vehiclesInmaintenance: 0 });
});
test("unfiltered fleet preserves the original immutable snapshot", () => {
  assert.equal(filterFleetVehicles(fleet, "  ", "all"), fleet);
});
test("fleet search preserves order and combines case insensitive query with exact status", () => {
  assert.deepEqual(filterFleetVehicles(fleet, " TOYOTA ", "all").map(v => v.vehicle_id), [1, 2]);
  assert.deepEqual(filterFleetVehicles(fleet, "toyota", "in use").map(v => v.vehicle_id), [2]);
  assert.deepEqual(filterFleetVehicles(fleet, "test driver", "all").map(v => v.vehicle_id), [2]);
  assert.deepEqual(filterFleetVehicles(fleet, "2022", "all").map(v => v.vehicle_id), [1]);
  assert.deepEqual(filterFleetVehicles(fleet, "missing", "all"), []);
  assert.deepEqual(filterFleetVehicles(fleet, "", "maintenance").map(v => v.vehicle_id), [3]);
});

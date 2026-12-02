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

import { buildFleetOverview } from "../src/features/fleet/components/fleet-overview.js";

test("overview accounts for every vehicle, including unknown status and empty fleets", () => {
  const snapshot = buildFleetOverview(fleet);
  assert.equal(snapshot.total,5);
  assert.equal(snapshot.availability,20);
  assert.equal(snapshot.unknownVehicles,1);
  assert.equal(snapshot.distribution.reduce((sum,item)=>sum+item.count,0),5);
  assert.deepEqual(snapshot.attention.map(v=>v.vehicle_id),[4,3,5]);
  assert.equal(buildFleetOverview([]).availability,null);
  assert.equal(buildFleetOverview([]).attention.length,0);
});

test("unknown status filter includes all unrecognized status values and composes with search", () => {
  const records=[...fleet,{vehicle_id:6,status:"unrecognized",plate_number:"RAD 006 A"}];
  assert.deepEqual(filterFleetVehicles(records,"","unknown").map(v=>v.vehicle_id),[5,6]);
  assert.deepEqual(filterFleetVehicles(records,"006","unknown").map(v=>v.vehicle_id),[6]);
});

test("assignment overview uses recorded driver references without inferring eligibility or status", () => {
  const records=[{vehicle_id:1,status:"in use",assigned_driver_id:"D-1"},{vehicle_id:2,status:"available",firstname:"Unrelated"},{vehicle_id:3,status:"maintenance",assigned_driver_id:"D-2"}];
  assert.deepEqual(buildFleetOverview(records).assigned.map(v=>v.vehicle_id),[1,3]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { readDriverDirectory, driverVehicles, filterDrivers } from "../src/features/fleet/drivers/driver-directory.js";
const drivers=Object.freeze([{employee_id:"D-2",firstname:"Sample",lastname:"Driver"},{employee_id:"D-3",firstname:"Sample",lastname:"Driver"},{employee_id:"D-4",firstname:"Other",lastname:"Employee"}]);
const vehicles=Object.freeze([{vehicle_id:2,assigned_driver_id:"D-2"},{vehicle_id:3,assigned_driver_id:"D-3"},{vehicle_id:4,assigned_driver_id:null}]);
const response=employees=>({ok:true,json:async()=>({success:true,employees})});
test("approved driver directory whitelists fields and rejects duplicate references",async()=>{
  assert.deepEqual(await readDriverDirectory(response([{...drivers[0],national_id:"PRIVATE",licence:"PRIVATE"}])),[drivers[0]]);
  await assert.rejects(readDriverDirectory(response([drivers[0],drivers[0]])),/Duplicate/);
  await assert.rejects(readDriverDirectory(response([{employee_id:"",firstname:"A",lastname:"B"}])),/Invalid/);
  await assert.rejects(readDriverDirectory({ok:false}),/retrieval failed/);
});
test("driver custody uses exact employee identifier, never a matching name",()=>{
  assert.deepEqual(driverVehicles(vehicles,"D-2").map(v=>v.vehicle_id),[2]);
  assert.deepEqual(driverVehicles(vehicles,"D-4"),[]);
});
test("search and custody filter compose without mutating records",()=>{
  assert.deepEqual(filterDrivers(drivers,vehicles," sample ","assigned").map(d=>d.employee_id),["D-2","D-3"]);
  assert.deepEqual(filterDrivers(drivers,vehicles,"D-4","unassigned").map(d=>d.employee_id),["D-4"]);
  assert.deepEqual(filterDrivers(drivers,vehicles,"D-2","unassigned"),[]);
  assert.equal(drivers.length,3);
});

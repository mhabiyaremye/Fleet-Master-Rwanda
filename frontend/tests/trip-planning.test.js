import test from "node:test";
import assert from "node:assert/strict";
import {validateTripPlan,planningVehicles} from "../src/features/fleet/trips/trip-planning.js";
const vehicles=[{vehicle_id:1,status:"available"},{vehicle_id:2,status:"maintenance"},{vehicle_id:3,status:"in use",assigned_driver_id:"D-2"}];
const drivers=[{employee_id:"D-1"},{employee_id:"D-2"}];
const plan={purpose:"Delivery",origin:"Kigali",destination:"Musanze",departure:"2027-01-01",returnDate:"2027-01-02",vehicleId:"1",driverId:"D-1",budget:"15000"};
test("valid trip preview preserves exact resource references and whole RWF",()=>{const result=validateTripPlan(plan,vehicles,drivers);assert.equal(result.ok,true);assert.equal(result.plan.vehicleId,1);assert.equal(result.plan.budget,15000);});
test("unsafe vehicles excluded",()=>{assert.deepEqual(planningVehicles(vehicles).map(v=>v.vehicle_id),[1,3]);});
for(const changes of [{vehicleId:"2"},{vehicleId:"99"},{vehicleId:"3"},{driverId:"D-9"},{returnDate:"2026-12-31"},{departure:"2027-02-30"},{budget:"1.5"},{budget:"-1"},{purpose:" "}])test("invalid preview "+JSON.stringify(changes),()=>assert.equal(validateTripPlan({...plan,...changes},vehicles,drivers).ok,false));

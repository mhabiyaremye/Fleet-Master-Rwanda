"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {validateVehicle,listTenantVehicles,getTenantVehicle,VehicleInputError}=require("../src/modules/vehicles/tenant-vehicle.service.js");
const valid={plate_number:" TEST ",make:"Toyota",model:"RAV4",year:2022,current_odometer:0};
test("tenant vehicle input matches actual database limits",()=>{
 assert.deepEqual(validateVehicle(valid),{plate:"TEST",make:"Toyota",model:"RAV4",year:2022,odometer:0});
 for(const patch of [{plate_number:"x".repeat(21)},{make:"x".repeat(21)},{model:""},{year:1979},{current_odometer:-1},{current_odometer:"1.5"},{plate_number:"A\x00B"}])assert.throws(()=>validateVehicle({...valid,...patch}),VehicleInputError);
});
test("tenant vehicle pagination rejects invalid bounds before connecting",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const options of [{limit:0},{limit:101},{after:-1},{after:"01"}])await assert.rejects(listTenantVehicles(pool,{},options),VehicleInputError);
 await assert.rejects(getTenantVehicle(pool,{},"0"),VehicleInputError);
});

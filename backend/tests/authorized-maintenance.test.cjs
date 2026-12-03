"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {startAuthorizedMaintenance,AuthorizedMaintenanceError}=require("../src/modules/maintenance/authorized-maintenance.service.js");
test("authorized maintenance rejects malformed identifiers and odometers before database access",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const [vehicle,request,reading] of [[0,"1",0],[1,"01",0],[1,1,0],[1,"9223372036854775808",0],[1,"1",-1],[1,"1","1.5"],[1,"1",undefined]])await assert.rejects(startAuthorizedMaintenance(pool,{},vehicle,request,{odometer_reading:reading}),AuthorizedMaintenanceError);
});

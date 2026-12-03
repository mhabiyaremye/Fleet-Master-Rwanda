"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {startAuthorizedMaintenance,AuthorizedMaintenanceError}=require("../src/modules/maintenance/authorized-maintenance.service.js");
test("authorized maintenance rejects malformed identifiers and odometers before database access",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const [vehicle,request,reading] of [[0,"1",0],[1,"01",0],[1,1,0],[1,"9223372036854775808",0],[1,"1",-1],[1,"1","1.5"],[1,"1",undefined]])await assert.rejects(startAuthorizedMaintenance(pool,{},vehicle,request,{odometer_reading:reading}),AuthorizedMaintenanceError);
});

const {completeAuthorizedMaintenance,confirmAuthorizedMaintenanceReady}=require("../src/modules/maintenance/authorized-maintenance.service.js");
test("maintenance completion requires exact bounded cost and evidence",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 const input={odometer_reading:100,actual_cost:"100.00",completion_note:"Synthetic completion",invoice_reference:"INV-1"};
 for(const patch of [{actual_cost:1},{actual_cost:"1.001"},{actual_cost:"-1"},{actual_cost:"10000000000"},{invoice_reference:null},{completion_note:" "}])await assert.rejects(completeAuthorizedMaintenance(pool,{},1,1,{...input,...patch}),AuthorizedMaintenanceError);
});
test("maintenance readiness requires explicit safety confirmation and note",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const input of [{safety_confirmed:false,readiness_note:"Checked"},{safety_confirmed:true,readiness_note:" "},{safety_confirmed:"true",readiness_note:"Checked"}])await assert.rejects(confirmAuthorizedMaintenanceReady(pool,{},1,1,input),AuthorizedMaintenanceError);
});

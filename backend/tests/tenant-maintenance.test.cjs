"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {listTenantMaintenance,withdrawUnsafeVehicle,TenantMaintenanceError}=require("../src/modules/maintenance/tenant-maintenance.service.js");
test("tenant maintenance rejects malformed identifiers and invalid pagination",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const id of [0,"01",-1,2147483648])await assert.rejects(listTenantMaintenance(pool,{},id),TenantMaintenanceError);
 for(const opts of [{limit:101},{after:-1}])await assert.rejects(listTenantMaintenance(pool,{},1,opts),TenantMaintenanceError);
});
test("safety withdrawal requires a meaningful bounded reason",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const reason of [null," ","x".repeat(2001),"a\x00b"])await assert.rejects(withdrawUnsafeVehicle(pool,{},1,reason),TenantMaintenanceError);
});

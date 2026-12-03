"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {reconcileMaintenance,listMaintenanceReconciliations,ReconciliationError}=require("../src/modules/maintenance/maintenance-reconciliation.service.js");
const pool={connect(){throw Error("Unexpected connection");}};
test("reconciliation requires explicit decision, valid IDs and meaningful note",async()=>{
 const valid={decision:"accepted",review_note:"Reviewed"};
 for(const input of [{decision:"paid",review_note:"Reviewed"},{...valid,review_note:" "},{...valid,review_note:"x".repeat(2001)},{...valid,review_note:"a\x00b"}])await assert.rejects(reconcileMaintenance(pool,{},1,1,input),ReconciliationError);
 for(const id of [0,"01",2147483648])await assert.rejects(reconcileMaintenance(pool,{},1,id,valid),ReconciliationError);
 await assert.rejects(listMaintenanceReconciliations(pool,{},{after:"01"}),ReconciliationError);
});

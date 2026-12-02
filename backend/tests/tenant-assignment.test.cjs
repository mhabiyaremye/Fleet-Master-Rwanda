"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {assignTenantVehicle,unassignTenantVehicle,TenantAssignmentError}=require("../src/modules/assignments/tenant-assignment.service.js");
test("assignment rejects malformed vehicle and membership identifiers before database access",async()=>{
 const pool={connect(){throw Error("Unexpected database access");}};
 for(const id of [0,-1,"01","1.5",2147483648])await assert.rejects(assignTenantVehicle(pool,{},id,"1"),TenantAssignmentError);
 for(const id of [1,"0","01","9223372036854775808"])await assert.rejects(assignTenantVehicle(pool,{},1,id),TenantAssignmentError);
});
test("unassignment requires a stable expected history ID and bounded reason",async()=>{
 const pool={connect(){throw Error("Unexpected database access");}};
 for(const [id,reason] of [[undefined,"manual"],["01","manual"],["1"," "],["1","x".repeat(101)],["1","a\x00b"]])await assert.rejects(unassignTenantVehicle(pool,{},1,id,reason),TenantAssignmentError);
});

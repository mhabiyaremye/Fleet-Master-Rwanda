"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {listTenantEmployees,listTenantDrivers,getTenantEmployee,EmployeeInputError}=require("../src/modules/accounts/tenant-employee.service.js");
test("membership queries reject invalid bigint cursors and page sizes before acquiring clients",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const options of [{after:1},{after:"01"},{after:"9223372036854775808"},{limit:0},{limit:101},{limit:"50"}]){
  await assert.rejects(listTenantEmployees(pool,{},options),EmployeeInputError);
  await assert.rejects(listTenantDrivers(pool,{},options),EmployeeInputError);
 }
 for(const id of [1,"0","01","-1","9223372036854775808"])await assert.rejects(getTenantEmployee(pool,{},id),EmployeeInputError);
});

test("employee search rejects non-string oversized and control input before acquiring clients",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const search of [42,["a"],{}, "a".repeat(81),"x\u0000","a\nb"])await assert.rejects(listTenantEmployees(pool,{}, {search}),EmployeeInputError);
});

 test("employee status filter rejects unknown, ambiguous and non-string values before acquiring clients",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const status of ["", "all","Approved","approved OR true",42,null,["pending","approved"],{}])await assert.rejects(listTenantEmployees(pool,{}, {status}),EmployeeInputError);
});

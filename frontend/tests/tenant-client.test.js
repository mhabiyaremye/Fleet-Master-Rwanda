import {test} from "node:test";
import assert from "node:assert/strict";
import {tenantRequest,tripPayload,employeeDirectoryPath} from "../src/features/tenant/tenant-client.js";
import {employeeDetailsPath,parseEmployeeDetail} from "../src/features/tenant/employee-details.ts";
test("tenant client scopes endpoint and sends authenticated JSON",async()=>{
 const result=await tenantRequest(async(path,options)=>{assert.equal(path,"/api/tenant/trips");assert.equal(options.headers.Authorization,"Bearer synthetic");assert.equal(JSON.parse(options.body).purpose,"Trip");return new Response(JSON.stringify({success:true,trip:{trip_id:"1"}}));},"synthetic","/trips",{method:"POST",body:{purpose:"Trip"}});
 assert.equal(result.trip.trip_id,"1");
 await assert.rejects(tenantRequest(async()=>new Response("",{status:403}),"synthetic","/trips"),/not permitted/);
});
test("trip payload uses recorded assignment rather than caller-supplied driver",()=>{
 const plan={vehicleId:"2",purpose:"Test",origin:"A",destination:"B",departure:"2027-01-01",returnDate:"2027-01-02",budget:"5000",driverId:"999"};
 assert.equal(tripPayload(plan,[{vehicle_id:2,status:"in use",assignment_id:"7",assigned_membership_id:"8"}]).driver_membership_id,"8");
 assert.throws(()=>tripPayload(plan,[{vehicle_id:2,status:"available"}]),/active driver assignment/);
});

test("employee directory sends encoded literal search and exact string cursor",()=>{
 const url=new URL(employeeDirectoryPath("A&B + %_","9007199254740993"),"https://fixture.invalid");
 assert.equal(url.pathname,"/employees");
 assert.deepEqual(Object.fromEntries(url.searchParams),{limit:"15",after:"9007199254740993",search:"A&B + %_"});
});

test("employee details uses a canonical bigint membership identifier only",()=>{
 assert.equal(employeeDetailsPath("9007199254740993"),"/employees/9007199254740993");
 for(const id of [1,"0","01","-1","1/2","1?x=y","9223372036854775808",null])assert.throws(()=>employeeDetailsPath(id),/Invalid employee record/);
});

test("employee details validates exact response identity and safe projection",()=>{
 const row={membership_id:"9007199254740993",employee_id:"EMP-1",firstname:"Synthetic",lastname:null,role:"Driver",status:"approved",account_status:"deactivated"};
 assert.deepEqual(parseEmployeeDetail(row,row.membership_id),row);
 for(const bad of [null,{...row,membership_id:"2"},{...row,account_status:undefined},{...row,email:"unexpected"},{...row,firstname:42}])assert.throws(()=>parseEmployeeDetail(bad,row.membership_id),/Invalid employee record/);
});

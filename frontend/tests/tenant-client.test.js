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

import {decisionInput,decisionMarker,submitMembershipDecision} from "../src/features/tenant/membership-decision.ts";
test("membership decision request accepts only shared operational roles and canonical IDs",()=>{
 assert.deepEqual(decisionInput("approve","Driver"),{action:"approve",role:"Driver"});
 assert.deepEqual(decisionInput("reject",undefined),{action:"reject"});
 for(const role of ["admin","driver",null])assert.throws(()=>decisionInput("approve",role));
 assert.throws(()=>decisionInput("reject","Driver"));assert.throws(()=>decisionMarker("1","01"));
 assert.equal(decisionMarker("2","9007199254740993"),"fmr.membership.unconfirmed:2:9007199254740993");
});
test("membership decision client requires exact confirmed server response and never retries",async()=>{
 let calls=0;
 const result=await submitMembershipDecision(async(path,options)=>{calls++;assert.equal(path,"/api/tenant/employees/9/decision");assert.equal(options.method,"POST");assert.deepEqual(JSON.parse(options.body),{action:"approve",role:"Driver"});return new Response(JSON.stringify({success:true,decision:{ok:true,proposal:{organizationId:"1",targetMembershipId:"9",action:"approve",expectedStatus:"pending",nextStatus:"approved",nextRole:"Driver"},decidedAt:"2026-12-12T00:00:00Z"}}));},"synthetic","1","9",{action:"approve",role:"Driver"});
 assert.equal(result.kind,"confirmed");assert.equal(calls,1);
 for(const response of [()=>new Response("",{status:503}),()=>new Response(JSON.stringify({success:true,decision:{ok:true,proposal:{organizationId:"2"}}})),()=>{throw Error("network");}]){
  const outcome=await submitMembershipDecision(async()=>{calls++;return response();},"synthetic","1","9",{action:"reject"});assert.equal(outcome.kind,"unknown");
 }
 assert.equal(calls,4);
 assert.equal((await submitMembershipDecision(async()=>new Response(JSON.stringify({success:false,code:"MEMBERSHIP_STATE_CONFLICT"}),{status:409}),"synthetic","1","9",{action:"reject"})).kind,"denied");
});

import {test} from "node:test";
import assert from "node:assert/strict";
import {tenantRequest,tripPayload,employeeDirectoryPath,parseEmployeeSummary} from "../src/features/tenant/tenant-client.js";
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
 const result=await submitMembershipDecision(async(path,options)=>{calls++;assert.equal(path,"/api/tenant/employees/9/decision");assert.equal(options.method,"POST");assert.deepEqual(JSON.parse(options.body),{action:"approve",role:"Driver"});return new Response(JSON.stringify({success:true,decision:{ok:true,proposal:{organizationId:"1",actorMembershipId:"2",targetMembershipId:"9",action:"approve",expectedStatus:"pending",nextStatus:"approved",previousRole:null,nextRole:"Driver"},decidedAt:"2026-12-12T00:00:00Z"}}));},"synthetic","1","9","2",{action:"approve",role:"Driver"});
 assert.equal(result.kind,"confirmed");assert.equal(calls,1);
 for(const response of [()=>new Response("",{status:503}),()=>new Response(JSON.stringify({success:true,decision:{ok:true,proposal:{organizationId:"2"}}})),()=>{throw Error("network");}]){
  const outcome=await submitMembershipDecision(async()=>{calls++;return response();},"synthetic","1","9","2",{action:"reject"});assert.equal(outcome.kind,"unknown");
 }
 assert.equal(calls,4);
 assert.equal((await submitMembershipDecision(async()=>new Response(JSON.stringify({success:false,code:"MEMBERSHIP_STATE_CONFLICT"}),{status:409}),"synthetic","1","9","2",{action:"reject"})).kind,"denied");
});

function confirmedDecision(action="reject",role=null){
 return {success:true,decision:{ok:true,proposal:{
  organizationId:"1",actorMembershipId:"2",targetMembershipId:"9",action,expectedStatus:"pending",
  nextStatus:action==="approve"?"approved":"rejected",previousRole:role,nextRole:role
 },decidedAt:"2026-12-12T09:42:00.123456Z"}};
}
async function readDecision(payload,input={action:"reject"},status=200,actor="2"){
 let calls=0;
 const outcome=await submitMembershipDecision(async()=>{calls++;return new Response(JSON.stringify(payload),{status});},"synthetic","1","9",actor,input);
 assert.equal(calls,1);return outcome.kind;
}
test("membership confirmation requires every explicit envelope and proposal field",async()=>{
 const valid=confirmedDecision();
 assert.equal(await readDecision(valid),"confirmed");
 for(const path of [[],["decision"],["decision","proposal"]]){
  const source=path.reduce((v,k)=>v[k],valid);
  for(const key of Object.keys(source)){
   const missing=structuredClone(valid);delete path.reduce((v,k)=>v[k],missing)[key];
   assert.equal(await readDecision(missing),"unknown",path.concat(key).join("."));
  }
  const extra=structuredClone(valid);path.reduce((v,k)=>v[k],extra).unexpected=true;
  assert.equal(await readDecision(extra),"unknown","unexpected "+path.join("."));
 }
 const missingBoth=confirmedDecision();delete missingBoth.decision.proposal.previousRole;delete missingBoth.decision.proposal.nextRole;
 assert.equal(await readDecision(missingBoth),"unknown","both missing roles");
});
test("membership confirmation binds canonical actor organization and target identifiers to authenticated context",async()=>{
 for(const [field,values] of [
  ["actorMembershipId",["3","9","02",2,null,"9223372036854775808"]],
  ["organizationId",["2","01",1,null]],
  ["targetMembershipId",["2","09",9,null,"9223372036854775808"]]
 ]){
  for(const value of values){const result=confirmedDecision();result.decision.proposal[field]=value;assert.equal(await readDecision(result),"unknown",field+":"+String(value));}
 }
 const exact=confirmedDecision();exact.decision.proposal.actorMembershipId="9007199254740993";
 assert.equal(await readDecision(exact,{action:"reject"},200,"9007199254740993"),"confirmed");
 let calls=0;for(const actor of ["9","02",2,null,"9223372036854775808"]){
  const outcome=await submitMembershipDecision(async()=>{calls++;throw Error("must not dispatch");},"synthetic","1","9",actor,{action:"reject"});
  assert.equal(outcome.kind,"unknown");
 }
 assert.equal(calls,0);
});
test("membership confirmation validates roles transition and database UTC timestamp",async()=>{
 for(const role of [null,"Driver","Fleet Manager","Finance Manager"])assert.equal(await readDecision(confirmedDecision("reject",role)),"confirmed");
 for(const role of ["admin","driver","",42,{},undefined]){
  const invalid=confirmedDecision();
  invalid.decision.proposal.previousRole=role;
  invalid.decision.proposal.nextRole=role;
  assert.equal(await readDecision(invalid),"unknown",String(role));
 }
 const approval=confirmedDecision("approve","Driver");approval.decision.proposal.previousRole=null;
 assert.equal(await readDecision(approval,{action:"approve",role:"Driver"}),"confirmed");
 for(const [field,value] of [["previousRole","admin"],["nextRole","Finance Manager"],["nextStatus","rejected"],["expectedStatus","approved"],["action","reject"]]){
  const invalid=structuredClone(approval);invalid.decision.proposal[field]=value;assert.equal(await readDecision(invalid,{action:"approve",role:"Driver"}),"unknown",field);
 }
 const different=confirmedDecision("reject","Driver");different.decision.proposal.nextRole=null;
 assert.equal(await readDecision(different),"unknown");
 for(const stamp of ["2026-02-30T09:42:00Z","2026-12-12","2026-12-12T24:00:00Z","2026-12-12T09:42:00+02:00","not a date",null]){
  const invalid=confirmedDecision();invalid.decision.decidedAt=stamp;assert.equal(await readDecision(invalid),"unknown",String(stamp));
 }
});
test("membership confirmation does not clear uncertainty on ambiguous HTTP responses",async()=>{
 assert.equal(await readDecision(confirmedDecision(),{action:"reject"},201),"unknown");
 for(const bad of [{success:false,code:"MEMBERSHIP_STATE_CONFLICT",extra:true},{success:false,code:"OTHER"},{success:true,code:"MEMBERSHIP_STATE_CONFLICT"}]){
  assert.equal(await readDecision(bad,{action:"reject"},409),"unknown");
 }
 assert.equal(await readDecision({success:false,code:"MEMBERSHIP_STATE_CONFLICT"},{action:"reject"},409),"denied");
});

test("employee directory filters only exact membership statuses without changing literal search or bigint cursor",()=>{
 for(const status of ["pending","approved","deactivated","rejected"]){
  const url=new URL(employeeDirectoryPath("A&B","9007199254740993",status),"https://fixture.invalid");
  assert.deepEqual(Object.fromEntries(url.searchParams),{limit:"15",after:"9007199254740993",search:"A&B",status});
 }
 for(const status of ["all","",null,["pending"],"Approved","approved&organizationId=2"])assert.throws(()=>employeeDirectoryPath("","0",status),/Invalid membership status/);
});
test("employee summary requires exact tenant identity and lossless internally consistent counts",()=>{
 const valid={organizationId:"9007199254740993",total:"9007199254740995",pending:"1",approved:"9007199254740993",deactivated:"0",rejected:"1"};
 assert.deepEqual(parseEmployeeSummary(valid,valid.organizationId),valid);
 for(const bad of [null,{...valid,organizationId:"2"},{...valid,total:"1"},{...valid,total:Number(valid.total)},{...valid,pending:"01"},{...valid,approved:"9223372036854775808"},{...valid,rejected:undefined},{...valid,extra:"0"}])assert.throws(()=>parseEmployeeSummary(bad,valid.organizationId),/Invalid employee summary/);
 assert.throws(()=>parseEmployeeSummary({...valid,organizationId:"01"},"01"),/Invalid employee summary/);
});

test("employee role and page size filters use the existing scoped endpoint",()=>{
 const url=new URL(employeeDirectoryPath("driver","9007199254740993","approved","Driver",30),"https://fixture.invalid");
 assert.deepEqual(Object.fromEntries(url.searchParams),{limit:"30",after:"9007199254740993",search:"driver",membershipRole:"Driver",status:"approved"});
 for(const role of ["driver","Owner",null,["Driver"]])assert.throws(()=>employeeDirectoryPath("","0",undefined,role,15),/Invalid employee filter/);
 for(const limit of [0,100,"30",NaN])assert.throws(()=>employeeDirectoryPath("","0",undefined,"",limit),/Invalid employee filter/);
});

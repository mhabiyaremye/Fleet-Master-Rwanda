"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {membershipDecisionSchema,proposeMembershipDecision}=require("../src/modules/accounts/tenant-membership-decision.mts");
const actor=Object.freeze({organizationId:"1",membershipId:"2",userId:3,role:"admin",membershipStatus:"approved",accountStatus:"approved",organizationStatus:"active"});
const target=Object.freeze({organizationId:"1",membershipId:"9007199254740993",userId:4,role:null,membershipStatus:"pending",accountStatus:"approved",employeeId:"EMP-004"});
const approval=Object.freeze({action:"approve",role:"Driver"});
const rejection=Object.freeze({action:"reject"});
const decide=(a=actor,t=target,body=approval,id=target.membershipId)=>proposeMembershipDecision(a,t,id,body);
const denied=(result,code)=>assert.deepEqual(result,{ok:false,code});
test("PRODUCT03A strict decision accepts only approval with operational role or bare rejection",()=>{
 for(const role of ["Driver","Fleet Manager","Finance Manager"])assert.deepEqual(membershipDecisionSchema.parse({action:"approve",role}),{action:"approve",role});
 assert.deepEqual(membershipDecisionSchema.parse(rejection),rejection);
 for(const body of [null,[],{}, {action:"approve"},{action:"approve",role:"admin"},{action:"approve",role:"driver"},{action:"reject",role:"Driver"},{action:"deactivate"},{action:"reactivate"},{action:"delete"}])assert.equal(membershipDecisionSchema.safeParse(body).success,false);
});
test("PRODUCT03A rejects caller-supplied authority and target fields",()=>{
 for(const key of ["organizationId","membershipId","userId","actorMembershipId","employeeId","status","accountStatus","expectedStatus","roleOverride","sessionId","databaseUrl","__proto__","constructor"]){
  for(const body of [approval,rejection]){
   const forged=JSON.parse(JSON.stringify(body).slice(0,-1)+","+JSON.stringify(key)+":\"forged\"}");
   denied(decide(actor,target,forged),"INVALID_MEMBERSHIP_DECISION");
  }
 }
});
test("PRODUCT03A preserves exact bigint target identity and rejects malformed references",()=>{
 for(const id of [1,"0","01","1e3","-1"," 1","1/2","9223372036854775808",null,{}])denied(decide(actor,target,approval,id),"INVALID_MEMBERSHIP_DECISION");
 const exact={...target,membershipId:"9223372036854775807"};
 assert.equal(decide(actor,exact,approval,exact.membershipId).proposal.targetMembershipId,exact.membershipId);
});
test("PRODUCT03A only current approved administrator snapshots in active organizations qualify",()=>{
 for(const a of [null,{}, {...actor,role:"Fleet Manager"},{...actor,role:"Driver"},{...actor,role:"Finance Manager"},{...actor,membershipStatus:"pending"},{...actor,membershipStatus:"deactivated"},{...actor,accountStatus:"rejected"},{...actor,organizationStatus:"suspended"},{...actor,organizationStatus:"closed"},{...actor,organizationId:1},{...actor,verified:true}]){
  denied(decide(a,target,approval),"MEMBERSHIP_ACCESS_DENIED");
  denied(decide(a,target,rejection),"MEMBERSHIP_ACCESS_DENIED");
 }
});
test("PRODUCT03A missing and foreign targets have identical denial, including same employee identifier",()=>{
 for(const t of [null,{}, {...target,organizationId:"2"},{...target,membershipId:"10"},{...target,accountStatus:"unknown"}]){
  denied(decide(actor,t,approval),"MEMBERSHIP_NOT_FOUND");
  denied(decide(actor,t,rejection),"MEMBERSHIP_NOT_FOUND");
 }
});
test("PRODUCT03A self, same global user and administrator targets are protected",()=>{
 for(const t of [{...target,membershipId:actor.membershipId},{...target,userId:actor.userId},{...target,role:"admin"}]){
  denied(decide(actor,t,approval,t.membershipId),"MEMBERSHIP_ACCESS_DENIED");
  denied(decide(actor,t,rejection,t.membershipId),"MEMBERSHIP_ACCESS_DENIED");
 }
});
test("PRODUCT03A only pending membership can be decided; repeated and competing decisions require fresh state",()=>{
 for(const status of ["approved","rejected","deactivated"]){
  denied(decide(actor,{...target,membershipStatus:status},approval),"MEMBERSHIP_STATE_CONFLICT");
  denied(decide(actor,{...target,membershipStatus:status},rejection),"MEMBERSHIP_STATE_CONFLICT");
 }
});
test("PRODUCT03A approval requires approved global identity and existing valid employee ID",()=>{
 for(const accountStatus of ["pending","rejected","deactivated"])denied(decide(actor,{...target,accountStatus}),"MEMBERSHIP_STATE_CONFLICT");
 for(const employeeId of [null,""," "," EMP ","x\u0000","a\nb","x".repeat(129)])denied(decide(actor,{...target,employeeId}),"MEMBERSHIP_STATE_CONFLICT");
 assert.equal(decide().ok,true);
});
test("PRODUCT03A proposal is immutable scoped metadata, not a write or global status change",()=>{
 const result=decide();
 assert.deepEqual(result,{ok:true,proposal:{organizationId:"1",actorMembershipId:"2",targetMembershipId:target.membershipId,action:"approve",expectedStatus:"pending",nextStatus:"approved",previousRole:null,nextRole:"Driver"}});
 assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.proposal));
 const pending={...target,accountStatus:"deactivated",employeeId:null,role:"Finance Manager"};
 const before=structuredClone(pending);
 const rejected=decide(actor,pending,rejection);
 assert.deepEqual(rejected.proposal,{...result.proposal,action:"reject",nextStatus:"rejected",previousRole:"Finance Manager",nextRole:"Finance Manager"});
 assert.deepEqual(pending,before);
 assert.equal(target.membershipStatus,"pending");
});

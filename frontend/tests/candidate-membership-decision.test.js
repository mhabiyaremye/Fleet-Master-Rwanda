import test from "node:test";
import assert from "node:assert/strict";
import {submitCookieMembershipDecision} from "../src/features/tenant/membership-decision.ts";
const input={action:"approve",role:"Driver"};
const data={success:true,decision:{ok:true,proposal:{organizationId:"11",actorMembershipId:"12",targetMembershipId:"13",action:"approve",expectedStatus:"pending",nextStatus:"approved",previousRole:null,nextRole:"Driver"},decidedAt:"2026-12-24T07:00:00.123456Z"}};
test("candidate membership decision sends exact cookie business path and applies only current exact authority",async()=>{
 let options;
 const result=await submitCookieMembershipDecision(async o=>{options=o;return {ok:true,status:200,code:null,data,generation:3};},g=>g===3,"11","13","12",input);
 assert.equal(result.kind,"confirmed");assert.equal(options.path,"/api/tenant/employees/13/decision");assert.equal(options.method,"POST");assert.deepEqual(options.json,input);assert.ok(!Object.hasOwn(options,"headers"));
 const stale=await submitCookieMembershipDecision(async()=>({ok:true,status:200,code:null,data,generation:3}),()=>false,"11","13","12",input);
 assert.equal(stale.kind,"unknown");
 const wrong=structuredClone(data);wrong.decision.proposal.actorMembershipId="99";
 assert.equal((await submitCookieMembershipDecision(async()=>({ok:true,status:200,code:null,data:wrong,generation:3}),()=>true,"11","13","12",input)).kind,"unknown");
});
test("candidate membership explicit denial differs from uncertain outcomes and never retries",async()=>{
 let calls=0;
 const request=async()=>{calls++;return {ok:false,status:409,code:"MEMBERSHIP_STATE_CONFLICT",data:null,generation:3};};
 assert.equal((await submitCookieMembershipDecision(request,()=>true,"11","13","12",input)).kind,"denied");
 assert.equal(calls,1);
 assert.equal((await submitCookieMembershipDecision(async()=>{calls++;return {ok:false,status:503,code:"MEMBERSHIP_OUTCOME_UNCONFIRMED",data:null,generation:3};},()=>true,"11","13","12",input)).kind,"unknown");
 assert.equal(calls,2);
});

import {test} from "node:test";
import assert from "node:assert/strict";
import {lifecycleIntent,lifecycleMarker,lifecyclePath,parseLifecycleIntent,parseLifecycleCurrent,lifecycleRequest} from "../src/features/tenant/membership-lifecycle.ts";
const scope={organizationId:"1",targetMembershipId:"9007199254740993",actorMembershipId:"2",role:"Driver"};
const op="12345678-1234-4123-8123-123456789abc";
const intent=lifecycleIntent(scope,"deactivate","0",op);
const event={ok:true,...scope,operationId:op,version:"1",action:"deactivate",previousStatus:"approved",nextStatus:"deactivated",revokedSessions:"1",occurredAt:"2026-12-12T11:00:00.123456Z"};
const envelope=e=>new Response(JSON.stringify({success:true,lifecycle:e}));
test("lifecycle intent is exact, durable and bound to the actor, target and organization",()=>{
 assert.deepEqual(parseLifecycleIntent(JSON.stringify(intent),scope),intent);
 assert.equal(lifecycleMarker("1",scope.targetMembershipId),"fmr.lifecycle.unconfirmed:1:9007199254740993");
 for(const x of [{...intent,actorMembershipId:"3"},{...intent,organizationId:"2"},{...intent,targetMembershipId:"3"},{...intent,role:"admin"},{...intent,expectedVersion:0},{...intent,expectedVersion:"9223372036854775807"},{...intent,operationId:"invalid"},{...intent,extra:true}])assert.throws(()=>parseLifecycleIntent(JSON.stringify(x),scope));
 assert.throws(()=>lifecyclePath("01"));assert.throws(()=>lifecyclePath("1","bad"));
 const current={ok:true,organizationId:"1",targetMembershipId:scope.targetMembershipId,status:"approved",version:"9007199254740993"};
 assert.equal(parseLifecycleCurrent(current,"1",scope.targetMembershipId,"approved"),current.version);
 for(const x of [{...current,status:"deactivated"},{...current,organizationId:"2"},{...current,version:"01"},{...current,extra:true}])assert.throws(()=>parseLifecycleCurrent(x,"1",scope.targetMembershipId,"approved"));
});
test("lifecycle response must bind all fields, operation version, role and transition",async()=>{
 let calls=0;
 const run=e=>lifecycleRequest(async(path,options)=>{calls++;assert.equal(path,"/api/tenant/employees/"+scope.targetMembershipId+"/lifecycle");assert.equal(options.method,"POST");assert.deepEqual(JSON.parse(options.body),{action:"deactivate",expectedVersion:"0",operationId:op});return envelope(e);},"synthetic",intent);
 assert.equal((await run(event)).kind,"confirmed");
 for(const k of Object.keys(event)){const e={...event};delete e[k];assert.equal((await run(e)).kind,"unknown",k);}
 for(const e of [{...event,actorMembershipId:"3"},{...event,role:"Fleet Manager"},{...event,version:"2"},{...event,action:"reactivate"},{...event,revokedSessions:1},{...event,occurredAt:"2026-02-30T11:00:00Z"},{...event,extra:true}])assert.equal((await run(e)).kind,"unknown");
 assert.equal(calls,1+Object.keys(event).length+7);
});
test("reconciliation is read-only and absence or malformed responses never clear uncertainty",async()=>{
 let calls=0;
 const reconcile=async response=>lifecycleRequest(async(path,options)=>{calls++;assert.equal(path,"/api/tenant/employees/"+scope.targetMembershipId+"/lifecycle/operations/"+op);assert.equal(options.method,"GET");assert.equal(options.body,undefined);return response;},"synthetic",intent,true);
 assert.equal((await reconcile(envelope(event))).kind,"confirmed");
 assert.equal((await reconcile(new Response(JSON.stringify({success:false,code:"MEMBERSHIP_NOT_FOUND"}),{status:404}))).kind,"unknown");
 assert.equal((await reconcile(envelope({...event,operationId:"12345678-1234-4123-8123-123456789abd"}))).kind,"unknown");
 assert.equal(calls,3);
 const denied=await lifecycleRequest(async()=>new Response(JSON.stringify({success:false,code:"MEMBERSHIP_CUSTODY_CONFLICT"}),{status:409}),"synthetic",intent);
 assert.equal(denied.kind,"denied");assert.match(denied.message,/custody/);
 const unknown=await lifecycleRequest(async()=>{throw Error("lost response");},"synthetic",intent);
 assert.equal(unknown.kind,"unknown");
});

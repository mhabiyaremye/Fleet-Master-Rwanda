"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
test("organization session creation rejects malformed identities without querying",async()=>{
 const client={query(){throw Error("Unexpected query");}};
 for(const patch of [{verifiedUserId:"1"},{verifiedUserId:0},{organizationId:1},{organizationId:"01"},{organizationId:"9223372036854775808"},{deviceInfo:{}},{deviceInfo:"x".repeat(1025)}])assert.equal(await createOrganizationSession(client,{verifiedUserId:1,organizationId:"1",...patch}),null);
 assert.equal(await createOrganizationSession(client,{}),null);
});
test("organization session creation denies missing authority and propagates database errors",async()=>{
 const args={verifiedUserId:1,organizationId:"2"};
 assert.equal(await createOrganizationSession({query:async()=>({rows:[]})},args),null);
 await assert.rejects(createOrganizationSession({query:async()=>{throw Error("unavailable");}},args),/unavailable/);
});
test("organization session creation uses returned membership and rejects inconsistent identity",async()=>{
 const args={verifiedUserId:1,organizationId:"9007199254740993"};
 const client={query:async(sql,params)=>{assert.equal(params[0],1);assert.equal(params[1],args.organizationId);assert.match(sql,/FOR SHARE OF u,m,o/);return {rows:[{id:params[2],user_id:1,organization_id:args.organizationId,membership_id:"9007199254740994",role:"Driver",expires_at:new Date("2026-12-02T18:00:00Z")}]};}};
 const session=await createOrganizationSession(client,args);
 assert.equal(session.role,"Driver");assert.equal(session.organizationId,args.organizationId);assert.equal(session.membershipId,"9007199254740994");assert.ok(Object.isFrozen(session));
 await assert.rejects(createOrganizationSession({query:async()=>({rows:[{}]})},args),/Unexpected organization session identity/);
});

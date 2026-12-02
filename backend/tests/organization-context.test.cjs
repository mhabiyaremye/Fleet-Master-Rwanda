"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolveOrganizationContext,validOrganizationId}=require("../src/middleware/organization-context.js");
test("organization identifiers preserve bigint precision and reject noncanonical input",()=>{
 for(const value of ["1","9007199254740993","9223372036854775807"])assert.equal(validOrganizationId(value),true);
 for(const value of [1,null,"0","01","-1","1e3"," 1","9223372036854775808","999999999999999999999999"])assert.equal(validOrganizationId(value),false);
});
test("invalid context identity never queries the database",async()=>{
 const client={query(){throw Error("Unexpected query");}};
 const identity={userId:1,sid:"00000000-0000-4000-8000-000000000001"};
 for(const invalid of [null,{...identity,userId:0},{...identity,userId:"1"},{...identity,sid:"bad"}])assert.equal(await resolveOrganizationContext(client,invalid,"1"),null);
 assert.equal(await resolveOrganizationContext(client,identity,undefined),null);
});
test("context resolution never falls back to the legacy identity role or hides database failures",async()=>{
 const identity={userId:1,sid:"00000000-0000-4000-8000-000000000001",role:"admin"};
 assert.equal(await resolveOrganizationContext({query:async()=>({rows:[]})},identity,"1"),null);
 await assert.rejects(resolveOrganizationContext({query:async()=>{throw Error("database unavailable");}},identity,"1"),/database unavailable/);
});

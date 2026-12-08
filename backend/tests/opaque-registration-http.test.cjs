"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createOpaqueRegistrationHandler}=require("../src/modules/accounts/opaque-registration-http.js");
const origin="https://fleet.example.test";
const headers={origin,"x-fmr-request":"1","content-type":"application/json"};
const input={firstname:"Synthetic",lastname:"Employee",employeeId:"D-1",gender:"Male",email:"test@example.test",password:"synthetic-only"};
function fixture(overrides={}){
 const calls=[];
 const handler=createOpaqueRegistrationHandler({mode:"legacy",expectedOrigin:origin,
  pool:{query:async(sql,args)=>{calls.push(["insert",sql,args]);return {rowCount:1};}},
  trustedSourceIp:async()=>{calls.push(["source"]);return "192.0.2.1";},
  acquireAdmission:async args=>{calls.push(["admission",args]);return {status:200,release:async()=>{calls.push(["release"]);}};},
  hashNewPassword:async password=>{calls.push(["hash",password]);return {status:200,hash:"synthetic-approved-hash"};},
  ...overrides});
 return {handler,calls};
}
async function run(handler,{h=headers,body=input,secure=true,method="POST",rawHeaders}={}){
 const res={headers:{},set(k,v){this.headers[k.toLowerCase()]=v;return this;},status(s){this.code=s;return this;},json(value){this.body=value;return this;}};
 await handler({method,headers:h,rawHeaders:rawHeaders??Object.entries(h).flat(),body,secure},res);
 return res;
}
test("registration requires explicit legacy mode and every security dependency",()=>{
 for(const change of [{mode:"tenant"},{trustedSourceIp:null},{acquireAdmission:null},{hashNewPassword:null},{pool:null},{expectedOrigin:"http://fleet.example.test"}]){
  assert.throws(()=>fixture(change),TypeError);
 }
});
test("origin, HTTPS, duplicate header, request marker and bearer checks run before any dependency",async()=>{
 const f=fixture();
 for(const opts of [{secure:false},{h:{...headers,origin:"null",referer:origin+"/register"}},{h:{...headers,origin:"https://evil.example.test"}},{h:{origin,"content-type":"application/json"}},{h:{...headers,authorization:"Bearer synthetic"}},{rawHeaders:[...Object.entries(headers).flat(),"Origin",origin]}]){
  const r=await run(f.handler,opts);assert.equal(r.code,403);assert.equal(r.headers["cache-control"],"no-store");
 }
 assert.equal(f.calls.length,0);
});
test("anonymous JSON POST accepts trusted Referer fallback and unrelated staging cookie",async()=>{
 const f=fixture();
 const r=await run(f.handler,{h:{referer:origin+"/register","x-fmr-request":"1","content-type":"application/json; charset=utf-8",cookie:"__Host-fmr_staging=synthetic"}});
 assert.equal(r.code,201);
 assert.deepEqual(r.body,{success:true,message:"User added"});
 assert.equal(r.headers["set-cookie"],undefined);
 assert.deepEqual(f.calls.map(x=>x[0]),["source","admission","hash","insert","release"]);
 assert.deepEqual(f.calls[1][1],{operation:"register",email:input.email,sourceIp:"192.0.2.1"});
 assert.match(f.calls[3][1],/NULL,'pending'\)/);
 assert.deepEqual(f.calls[3][2],[input.firstname,input.lastname,input.employeeId,input.gender,input.email,"synthetic-approved-hash"]);
 assert.equal(JSON.stringify(r.body).includes(input.password),false);
});
test("existing, malformed or duplicate app cookies and session proof cannot register",async()=>{
 const f=fixture();
 for(const h of [{...headers,cookie:"__Host-fmr_session=bad"},{...headers,cookie:"__Host-fmr_session"},{...headers,cookie:"__Host-fmr_session=a; __Host-fmr_session=b"},{...headers,"x-fmr-csrf":"synthetic"},{...headers,"x-fmr-session-version":"synthetic"}]){
  const r=await run(f.handler,{h});assert.equal(r.code,409);assert.equal(r.headers["set-cookie"],undefined);
 }
 assert.equal(f.calls.length,0);
});
test("mixed/tenant flags, non-POST and ambiguous or compressed body fail closed",async()=>{
 const f=fixture();
 const saved=process.env.TENANT_INTEGRATION_ENABLED;
 try{process.env.TENANT_INTEGRATION_ENABLED="true";assert.equal((await run(f.handler)).code,403);}
 finally{if(saved===undefined)delete process.env.TENANT_INTEGRATION_ENABLED;else process.env.TENANT_INTEGRATION_ENABLED=saved;}
 assert.equal((await run(f.handler,{method:"GET"})).code,405);
 for(const opts of [{h:{...headers,"content-type":"text/plain"}},{h:{...headers,"content-encoding":"gzip"}},{rawHeaders:[...Object.entries(headers).flat(),"Content-Type","application/json"]}]){
  assert.equal((await run(f.handler,opts)).code,400);
 }
 assert.equal(f.calls.length,0);
});
test("exact field schema prevents privilege, approval and organization injection before admission",async()=>{
 const f=fixture();
 for(const body of [{...input,role:"admin"},{...input,status:"approved"},{...input,organizationId:"2"},{...input,password:"a".repeat(1025)},{...input,password:"a\0b"},{...input,email:"invalid"},{...input,firstname:"\nTest"},{...input,gender:"invalid"},[]]){
  assert.equal((await run(f.handler,{body})).code,400);
 }
 assert.equal(f.calls.length,0);
});
test("trusted source failure and admission denial never reach password hashing or SQL",async()=>{
 const invalidSource=fixture({trustedSourceIp:async()=>"not-an-ip"});
 assert.equal((await run(invalidSource.handler)).code,503);assert.equal(invalidSource.calls.length,0);
 for(const admission of [{status:429,retryAfter:15},{status:429,retryAfter:0},{status:503},{status:200}]){
  const f=fixture({acquireAdmission:async()=>admission});
  const r=await run(f.handler);
  assert.equal(r.code,admission.retryAfter===15?429:503);
  if(r.code===429)assert.equal(r.headers["retry-after"],"15");
  assert.deepEqual(f.calls.map(x=>x[0]),["source"]);
 }
});
test("password policy rejects or fails unavailable, releases admission and never inserts",async()=>{
 for(const [result,status] of [[{status:400},400],[{status:503},503],[{status:200,hash:input.password},503],[{status:200,hash:""},503]]){
  const f=fixture({hashNewPassword:async()=>result});
  assert.equal((await run(f.handler)).code,status);
  assert.deepEqual(f.calls.map(x=>x[0]),["source","admission","release"]);
 }
});
test("duplicate identities and database failures are sanitized; admission always released",async()=>{
 for(const [error,status] of [[{code:"23505",constraint:"users_normalized_email_key"},409],[{code:"23505",constraint:"unexpected"},503],[Error("private SQL failure"),503]]){
  const f=fixture({pool:{query:async()=>{throw error;}}});
  const r=await run(f.handler);assert.equal(r.code,status);
  assert.equal(r.headers["set-cookie"],undefined);assert.equal(JSON.stringify(r.body).includes("private"),false);
  assert.deepEqual(f.calls.map(x=>x[0]),["source","admission","hash","release"]);
 }
});
test("release failure does not claim confirmed registration or retry insertion",async()=>{
 let inserts=0,releases=0;
 const f=fixture({acquireAdmission:async()=>({status:200,release:async()=>{releases++;throw Error("private");}}),
  pool:{query:async()=>{inserts++;return {rowCount:1};}}});
 const r=await run(f.handler);assert.equal(r.code,503);assert.equal(inserts,1);assert.equal(releases,1);
 assert.equal(r.headers["set-cookie"],undefined);
});

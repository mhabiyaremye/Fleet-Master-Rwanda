"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createOpaqueProtectedRequest}=require("../src/middleware/opaque-protected-request.js");
const {deriveCsrfToken}=require("../src/modules/auth/session-csrf.js");
const origin="https://fleet.example.test",key=Buffer.alloc(32,8);
const credential=Buffer.alloc(32,1).toString("base64url"),foreign=Buffer.alloc(32,2).toString("base64url");
const version="12345678-1234-4321-9876-123456789abc";
const sid="a2345678-1234-4321-9876-123456789abc";
const baseSession={sid,userId:9,role:"Driver",organizationId:"2",membershipId:"3",employeeId:"T-1",sessionVersion:version};
const safeHeaders={cookie:"__Host-fmr_session="+credential,"x-fmr-session-version":version};
const unsafeHeaders={...safeHeaders,origin,"x-fmr-request":"1","x-fmr-csrf":deriveCsrfToken(credential,key)};
function fixture({session=baseSession,mode="tenant",allowedRoles=["Driver"],reader}={}){
  const calls=[];
  const factory=createOpaqueProtectedRequest({pool:{},mode,expectedOrigin:origin,csrfKey:key,
    readSession:reader??(async(_pool,args)=>{calls.push(args);return session;})});
  return {middleware:factory(allowedRoles),calls,factory};
}
async function run(middleware,{method="GET",headers=safeHeaders,secure=true,rawHeaders,extra={}}={}){
  const req={method,headers,secure,rawHeaders:rawHeaders??Object.entries(headers).flat(),...extra};
  const res={headers:{},set(k,v){this.headers[k.toLowerCase()]=v;return this;},status(s){this.code=s;return this;},json(v){this.body=v;return this;}};
  let nextCount=0;
  await middleware(req,res,()=>{nextCount++;});
  return {req,res,nextCount};
}
test("protected routes require explicit known roles and trusted configuration",()=>{
  const {factory}=fixture();
  for(const roles of [undefined,[],["unknown"],"Driver"])assert.throws(()=>factory(roles),/Explicit protected route roles required/);
  assert.throws(()=>createOpaqueProtectedRequest({pool:{},mode:"tenant",expectedOrigin:"http://fleet.example.test",csrfKey:key}),/Invalid trusted origin/);
});
test("read preflight attaches immutable server-derived context, not client role or raw credential",async()=>{
  const {middleware,calls}=fixture();
  const {req,res,nextCount}=await run(middleware,{extra:{body:{role:"admin",organizationId:"99",userId:99},query:{role:"admin"}}});
  assert.equal(nextCount,1);assert.equal(res.headers["cache-control"],"no-store");
  assert.deepEqual(req.opaqueAccess,{mode:"tenant",identity:{userId:9,sid},sessionVersion:version,organizationId:"2",membershipId:"3",role:"Driver"});
  assert.ok(Object.isFrozen(req.opaqueAccess));assert.ok(Object.isFrozen(req.opaqueAccess.identity));
  assert.equal(JSON.stringify(req.opaqueAccess).includes(credential),false);
  assert.equal(Object.keys(req).includes("opaqueAccess"),false);
  assert.equal(calls.length,1);assert.equal(calls[0].touch,false);
});
test("missing, duplicate or malformed cookie and absent version never query repository",async()=>{
  const {middleware,calls}=fixture();
  for(const [headers,status] of [[{},401],[{...safeHeaders,cookie:safeHeaders.cookie+"; "+safeHeaders.cookie},401],[{...safeHeaders,cookie:"__Host-fmr_session=bad"},401],[{cookie:safeHeaders.cookie},409],[{...safeHeaders,"x-fmr-session-version":"bad"},409]]){
    const r=await run(middleware,{headers});assert.equal(r.res.code,status);assert.equal(r.nextCount,0);
  }
  assert.equal(calls.length,0);
});
test("unsafe operations require origin, marker and session-bound CSRF before database lookup",async()=>{
  const {middleware,calls}=fixture();
  for(const headers of [safeHeaders,{...unsafeHeaders,origin:"https://evil.example.test"},{...unsafeHeaders,"x-fmr-request":"0"},{...unsafeHeaders,"x-fmr-csrf":deriveCsrfToken(foreign,key)}]){
    const r=await run(middleware,{method:"PUT",headers});assert.equal(r.res.code,403);assert.equal(r.nextCount,0);
  }
  assert.equal(calls.length,0);
  const r=await run(middleware,{method:"PUT",headers:unsafeHeaders});
  assert.equal(r.nextCount,1);assert.equal(calls[0].touch,false);
});
test("reject insecure, bearer, duplicate header and mixed legacy context requests",async()=>{
  const {middleware,calls}=fixture();
  for(const options of [{secure:false},{headers:{...safeHeaders,authorization:"Bearer ignored"}},{rawHeaders:["Cookie",safeHeaders.cookie,"Cookie",safeHeaders.cookie]},{extra:{user:{role:"Driver"}}},{extra:{tenantAccess:{}}},{extra:{opaqueAccess:{}}}]){
    const r=await run(middleware,options);assert.equal(r.res.code,403);assert.equal(r.nextCount,0);
  }
  assert.equal(calls.length,0);
});
test("reject stale version, invalid session, foreign mode and wrong live role",async()=>{
  for(const [session,status] of [[null,401],[{...baseSession,organizationId:null,membershipId:null},401],[{...baseSession,sessionVersion:"12345678-1234-4321-9876-123456789abd"},409],[{...baseSession,role:"Finance Manager"},403]]){
    const {middleware,calls}=fixture({session});
    const r=await run(middleware);assert.equal(r.res.code,status);assert.equal(r.nextCount,0);
    assert.equal(calls[0].touch,false);
  }
});
test("legacy context is explicitly separate from tenant context",async()=>{
  const {middleware}=fixture({mode:"legacy",session:{...baseSession,organizationId:null,membershipId:null}});
  const r=await run(middleware);assert.equal(r.nextCount,1);assert.equal(r.req.opaqueAccess.mode,"legacy");
  const wrong=fixture({mode:"legacy"});assert.equal((await run(wrong.middleware)).res.code,401);
});
test("repository outage is sanitized and unsupported methods cannot run handlers",async()=>{
  const {middleware}=fixture({reader:async()=>{throw Error("private query details");}});
  const r=await run(middleware);assert.equal(r.res.code,503);assert.equal(r.nextCount,0);
  assert.equal(JSON.stringify(r.res.body).includes("private"),false);
  const unsupported=await run(middleware,{method:"TRACE"});
  assert.equal(unsupported.res.code,405);assert.equal(unsupported.nextCount,0);
});

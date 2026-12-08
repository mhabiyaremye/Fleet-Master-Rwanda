"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createOpaqueAuthHandlers}=require("../src/modules/auth/opaque-auth-http.js");
const {deriveCsrfToken}=require("../src/modules/auth/session-csrf.js");
const origin="https://fleet.example.test",key=Buffer.alloc(32,7);
const credential=Buffer.alloc(32,1).toString("base64url");
const other=Buffer.alloc(32,2).toString("base64url");
const version="12345678-1234-4321-9876-123456789abc";
const makeSession=()=>({sid:"internal-id",userId:9,role:"Driver",firstname:"Synthetic",lastname:"Employee",organizationId:"2",membershipId:"3",employeeId:"T-1",sessionVersion:version,expiresAt:new Date(Date.now()+28799000).toISOString(),lastActivityAt:new Date().toISOString()});
function fixture(overrides={}){
 const calls=[];
 const repo={
  issueOpaqueSession:async(_pool,args)=>{calls.push(["issue",args]);return {credential,session:makeSession()};},
  readOpaqueSession:async(_pool,args)=>{calls.push(["read",args]);return args.credential===credential?makeSession():null;},
  isOpaqueCredentialStale:async(_pool,args)=>{calls.push(["stale",args]);return args.credential===other;},
  revokeOpaqueSession:async(_pool,args)=>{calls.push(["revoke",args]);return args.credential===credential&&args.expectedVersion===version;}
 };
 const handlers=createOpaqueAuthHandlers({pool:{},mode:"tenant",expectedOrigin:origin,csrfKey:key,
  verifyLogin:async args=>{calls.push(["verify",args]);return {user:{id:9,password:"synthetic-hash"}};},repository:repo,...overrides});
 return {handlers,calls,repo};
}
async function run(handler,{headers={},body={},secure=true,rawHeaders}={}){
 const res={headers:{},set(k,v){this.headers[k.toLowerCase()]=v;return this;},status(s){this.code=s;return this;},json(v){this.body=v;return this;},end(){return this;}};
 await handler({headers,body,secure,rawHeaders:rawHeaders??Object.entries(headers).flat()},res);
 return res;
}
const publicHeaders={origin,"x-fmr-request":"1"};
const input={email:"test@example.test",password:"synthetic-only",organizationId:"2"};
const authHeaders={...publicHeaders,cookie:"__Host-fmr_session="+credential,"x-fmr-session-version":version,"x-fmr-csrf":deriveCsrfToken(credential,key)};
test("login projects safe profile and issues protected cookie, not bearer response",async()=>{
 const {handlers,calls}=fixture();
 const r=await run(handlers.login,{headers:publicHeaders,body:{...input,userId:999,role:"admin"}});
 assert.equal(r.code,200);assert.equal(r.headers["cache-control"],"no-store");
 assert.match(r.headers["set-cookie"],/^__Host-fmr_session=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
 assert.equal(r.body.profile.role,"Driver");assert.equal(r.body.profile.organizationId,"2");
 assert.equal(r.body.sessionVersion,version);assert.equal(r.body.csrfToken,deriveCsrfToken(credential,key));
 assert.equal(JSON.stringify(r.body).includes(credential),false);
 assert.equal(JSON.stringify(r.body).includes("synthetic-hash"),false);
 assert.equal(Object.hasOwn(r.body,"token"),false);
 assert.equal(calls[1][1].verifiedUserId,9);
});
test("unsafe boundary rejects insecure transport, foreign origin, missing marker, duplicate headers and bearer fallback",async()=>{
 const {handlers,calls}=fixture();
 for(const opts of [{secure:false,headers:publicHeaders},{headers:{"x-fmr-request":"1"}},{headers:{origin}},{headers:{...publicHeaders,origin:"null",referer:origin+"/login"}},{headers:{...publicHeaders,authorization:"Bearer ignored"}},{headers:publicHeaders,rawHeaders:["Origin",origin,"Origin",origin,"X-FMR-Request","1"]}]){
  assert.equal((await run(handlers.login,{...opts,body:input})).code,403);
 }
 assert.equal(calls.length,0);
});
test("login accepts trusted Referer fallback and rejects invalid tenant selection",async()=>{
 const {handlers,calls}=fixture();
 assert.equal((await run(handlers.login,{headers:{referer:origin+"/login","x-fmr-request":"1"},body:input})).code,200);
 assert.equal((await run(handlers.login,{headers:publicHeaders,body:{...input,organizationId:"01"}})).code,400);
 assert.equal(calls.length,2);
});
test("login failures are generic and never create sessions",async()=>{
 for(const [verified,status,code] of [[{status:401,body:{message:"private"}},401,"INVALID_CREDENTIALS"],[{status:429,retryAfter:7},429,"AUTH_THROTTLED"],[{status:503},503,"AUTH_UNAVAILABLE"]]){
  const {handlers,calls}=fixture({verifyLogin:async()=>verified});
  const r=await run(handlers.login,{headers:publicHeaders,body:input});
  assert.equal(r.code,status);assert.equal(r.body.code,code);assert.equal(r.headers["set-cookie"],undefined);
  if(status===429)assert.equal(r.headers["retry-after"],"7");
  assert.equal(calls.length,0);
 }
});
test("rotation requires previous session version and CSRF before verifying credentials",async()=>{
 const {handlers,calls}=fixture();
 const missing=await run(handlers.login,{headers:{...publicHeaders,cookie:authHeaders.cookie},body:input});
 assert.equal(missing.code,409);
 const foreign=await run(handlers.login,{headers:{...authHeaders,"x-fmr-csrf":deriveCsrfToken(other,key)},body:input});
 assert.equal(foreign.code,403);
 assert.equal((await run(handlers.login,{headers:{...publicHeaders,cookie:authHeaders.cookie+"; "+authHeaders.cookie},body:input})).code,403);
 assert.equal(calls.length,0);
});
test("login forwards previous proof and only publishes committed successor",async()=>{
 const {handlers,calls,repo}=fixture();
 repo.issueOpaqueSession=async(_pool,args)=>{calls.push(["issue",args]);return {credential:other,session:{...makeSession(),sessionVersion:"12345678-1234-4321-9876-123456789abd"}};};
 const response=await run(handlers.login,{headers:authHeaders,body:input});
 assert.equal(response.code,200);
 assert.equal(calls[1][1].previousCredential,credential);
 assert.equal(calls[1][1].previousVersion,version);
 assert.equal(response.body.csrfToken,deriveCsrfToken(other,key));
 assert.ok(response.headers["set-cookie"].startsWith("__Host-fmr_session="+other+";"));
 repo.issueOpaqueSession=async()=>({conflict:true});
 const stale=await run(handlers.login,{headers:authHeaders,body:input});
 assert.equal(stale.code,409);assert.equal(stale.headers["set-cookie"],undefined);
});
test("profile bootstrap uses cookie only without extending inactivity",async()=>{
 const {handlers,calls}=fixture();
 const r=await run(handlers.me,{headers:{cookie:authHeaders.cookie}});
 assert.equal(r.code,200);assert.equal(r.body.profile.firstname,"Synthetic");
 assert.equal(r.body.sessionVersion,version);assert.equal(calls[0][1].touch,false);
 assert.equal((await run(handlers.me)).code,401);
 assert.equal((await run(handlers.me,{headers:{cookie:authHeaders.cookie+"; "+authHeaders.cookie}})).code,401);
});
test("logout rejects missing or foreign CSRF and missing version before revocation",async()=>{
 const {handlers,calls}=fixture();
 for(const [patch,status] of [[{"x-fmr-csrf":undefined},403],[{"x-fmr-csrf":deriveCsrfToken(other,key)},403],[{"x-fmr-session-version":undefined},409]]){
  const headers={...authHeaders,...patch};for(const k of Object.keys(headers))if(headers[k]===undefined)delete headers[k];
  assert.equal((await run(handlers.logout,{headers})).code,status);
 }
 assert.equal(calls.length,0);
});
test("logout revokes current version then clears cookie; stale version does not clear",async()=>{
 const {handlers,calls}=fixture();
 const stale=await run(handlers.logout,{headers:{...authHeaders,"x-fmr-session-version":"12345678-1234-4321-9876-123456789abd"}});
 assert.equal(stale.code,409);assert.equal(stale.headers["set-cookie"],undefined);
 const r=await run(handlers.logout,{headers:authHeaders,body:{userId:999,sid:"ignored"}});
 assert.equal(r.code,204);assert.match(r.headers["set-cookie"],/^__Host-fmr_session=; Max-Age=0;/);
 assert.equal(calls[1][1].credential,credential);assert.equal(calls[1][1].expectedVersion,version);
});
test("dependency failures return sanitized errors and do not clear unconfirmed logout",async()=>{
 const {handlers,repo}=fixture();repo.revokeOpaqueSession=async()=>{throw Error("private failure");};repo.issueOpaqueSession=async()=>{throw Error("private failure");};repo.readOpaqueSession=async()=>{throw Error("private failure");};
 const r=await run(handlers.logout,{headers:authHeaders});assert.equal(r.code,503);assert.equal(r.body.code,"LOGOUT_UNCONFIRMED");assert.equal(r.headers["set-cookie"],undefined);assert.ok(!JSON.stringify(r.body).includes("private"));
 assert.equal((await run(handlers.login,{headers:publicHeaders,body:input})).code,503);
 assert.equal((await run(handlers.me,{headers:{cookie:authHeaders.cookie}})).code,503);
});

test("stale-cookie recovery clears only a repository-confirmed stale cookie",async()=>{
 const {handlers,calls}=fixture();
 const stale=await run(handlers.clearStale,{headers:{...publicHeaders,cookie:"__Host-fmr_session="+other}});
 assert.equal(stale.code,204);
 assert.match(stale.headers["set-cookie"],/^__Host-fmr_session=; Max-Age=0;/);
 const live=await run(handlers.clearStale,{headers:{...publicHeaders,cookie:authHeaders.cookie}});
 assert.equal(live.code,409);
 assert.equal(live.headers["set-cookie"],undefined);
 assert.equal(calls.length,2);
 assert.equal(calls.every(c=>c[0]==="stale"),true);
});
test("stale-cookie recovery requires trusted origin, secure transport, and unambiguous cookie",async()=>{
 const {handlers,calls}=fixture();
 for(const options of [
  {headers:{cookie:authHeaders.cookie}}, {secure:false,headers:authHeaders},
  {headers:{...authHeaders,origin:"https://foreign.example.test"}},
  {headers:{...publicHeaders,cookie:authHeaders.cookie+"; "+authHeaders.cookie}},
  {headers:{...publicHeaders,cookie:"__Host-fmr_session=invalid"}}
 ]){
  const result=await run(handlers.clearStale,options);
  assert.equal(result.code,403);
  assert.equal(result.headers["set-cookie"],undefined);
 }
 const absent=await run(handlers.clearStale,{headers:publicHeaders});
 assert.equal(absent.code,204);
 assert.equal(absent.headers["set-cookie"],undefined);
 assert.equal(calls.length,0);
});
test("stale-cookie recovery fails closed when database status is unknown",async()=>{
 const {handlers,repo}=fixture();
 repo.isOpaqueCredentialStale=async()=>{throw Error("Synthetic private error");};
 const r=await run(handlers.clearStale,{headers:authHeaders});
 assert.equal(r.code,503);
 assert.equal(r.headers["set-cookie"],undefined);
 assert.equal(r.body.code,"AUTH_UNAVAILABLE");
});

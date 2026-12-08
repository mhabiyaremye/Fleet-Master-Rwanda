import {test} from "node:test";
import assert from "node:assert/strict";
import {createCookieSessionController} from "../src/services/cookie-session.js";

const version="12345678-1234-4321-9876-123456789abc",csrf="A".repeat(43);
const profile={firstname:"Synthetic",lastname:null,role:"Driver",organizationId:"9007199254740993",membershipId:"2",employeeId:"D-1"};
const auth={success:true,profile,sessionVersion:version,csrfToken:csrf,expiresAt:"2026-12-08T18:00:00.000Z",lastActivityAt:"2026-12-08T10:00:00.000Z"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
const errorCode=code=>e=>e.code===code;
function fixture({mode="tenant",response=()=>json(auth)}={}){
 const calls=[];let reply=response;
 const controller=createCookieSessionController({mode,fetchImpl:async(path,options)=>{calls.push({path,options});return reply(path,options);}});
 return {controller,calls,reply:fn=>{reply=fn;}};
}
test("boot waits for server profile; immutable public snapshot has no transport proof or browser storage",async()=>{
 const {controller,calls}=fixture();
 assert.equal(controller.getSnapshot().status,"initial");
 await assert.rejects(controller.requestBusiness({path:"/api/tenant/vehicles"}),errorCode("SESSION_REQUIRED"));
 const pending=controller.restore();
 assert.equal(controller.getSnapshot().status,"checking");assert.equal(controller.getSnapshot().profile,null);
 const ready=await pending;
 assert.equal(ready.status,"authenticated");assert.deepEqual(ready.profile,profile);
 assert.equal(ready.effectiveExpiryAt,"2026-12-08T10:10:00.000Z");
 assert.ok(Object.isFrozen(ready)&&Object.isFrozen(ready.profile));
 assert.equal(Object.hasOwn(ready,"csrfToken"),false);assert.equal(Object.hasOwn(ready,"sessionVersion"),false);
 assert.equal(calls[0].path,"/api/tenant/auth/me");
 assert.equal(calls[0].options.headers.get("X-FMR-Session-Version"),null);
});
test("legacy profile is separate and strictly projected",async()=>{
 const legacy={...auth,profile:{firstname:null,lastname:"Synthetic",role:"admin"}};
 const f=fixture({mode:"legacy",response:()=>json(legacy)});
 assert.equal((await f.controller.restore()).status,"authenticated");
 assert.equal(f.calls[0].path,"/auth/me");
 f.reply(()=>json(auth));
 assert.equal((await f.controller.restore()).status,"unavailable");
 assert.equal(f.controller.getSnapshot().profile,null);
});
test("malformed authority, dates, unexpected fields and bearer responses never expose profile",async()=>{
 for(const payload of [
  {...auth,token:"synthetic"},{...auth,extra:true},{...auth,profile:{...profile,password:"synthetic"}},
  {...auth,profile:{...profile,role:"owner"}},{...auth,profile:{...profile,organizationId:9007199254740992}},
  {...auth,profile:{...profile,membershipId:"9223372036854775808"}},{...auth,profile:{...profile,employeeId:" "}},
  {...auth,profile:{...profile,lastname:12}},{...auth,expiresAt:"invalid"},
  {...auth,lastActivityAt:auth.expiresAt},{...auth,expiresAt:"2026-12-08T19:00:00.000Z"}
 ]){
  const {controller}=fixture({response:()=>json(payload)});
  assert.equal((await controller.restore()).status,"unavailable");
  assert.equal(controller.getSnapshot().profile,null);
 }
});
test("401 is anonymous, outage or malformed response is unavailable; protected operations fail closed",async()=>{
 for(const [reply,status] of [[()=>json({code:"SESSION_INVALID"},401),"anonymous"],[()=>json({code:"AUTH_UNAVAILABLE"},503),"unavailable"],[()=>{throw Error("synthetic private error");},"unavailable"]]){
  const f=fixture({response:reply});
  assert.equal((await f.controller.restore()).status,status);
  await assert.rejects(f.controller.requestBusiness({path:"/api/tenant/vehicles"}),errorCode("SESSION_REQUIRED"));
  assert.equal(f.calls.length,1);
 }
});
test("concurrent restore is single-flight and local invalidation prevents late restoration",async()=>{
 let release;
 const response=new Promise(resolve=>{release=resolve;});
 const f=fixture({response:()=>response});
 const first=f.controller.restore(),second=f.controller.restore();assert.equal(first,second);
 await Promise.resolve();
 assert.equal(f.calls.length,1);
 f.controller.invalidate();
 assert.equal(f.calls[0].options.signal.aborted,true);
 release(json(auth));await first;
 assert.equal(f.controller.getSnapshot().status,"locked");
 assert.equal((await f.controller.restore()).status,"locked");
 assert.equal(f.calls.length,1);
});
test("server session change or live role change requires explicit restoration",async()=>{
 for(const changed of [{...auth,sessionVersion:"12345678-1234-4321-9876-123456789abd"},{...auth,profile:{...profile,role:"Fleet Manager"}},{...auth,profile:{...profile,organizationId:"3"}}]){
  const f=fixture();await f.controller.restore();f.reply(()=>json(changed));
  assert.equal((await f.controller.restore()).status,"session-changed");
  assert.equal(f.controller.getSnapshot().profile,null);
  assert.equal((await f.controller.restore()).status,"session-changed");
  assert.equal(f.calls.length,2);
  assert.equal((await f.controller.restore({explicit:true})).status,"authenticated");
 }
});
test("authority comparison survives an unavailable revalidation; same authority may refresh metadata",async()=>{
 const f=fixture();const initial=await f.controller.restore();
 f.reply(()=>json({code:"AUTH_UNAVAILABLE"},503));
 assert.equal((await f.controller.restore()).status,"unavailable");
 assert.equal(f.controller.isCurrent(initial.generation),false);
 const later={...auth,lastActivityAt:"2026-12-08T10:05:00.000Z"};
 f.reply(()=>json(later));const ready=await f.controller.restore();
 assert.equal(ready.status,"authenticated");assert.equal(ready.effectiveExpiryAt,"2026-12-08T10:15:00.000Z");
 f.reply(()=>json({code:"AUTH_UNAVAILABLE"},503));await f.controller.restore();
 f.reply(()=>json({...auth,profile:{...profile,membershipId:"3"}}));
 assert.equal((await f.controller.restore()).status,"session-changed");
});
test("business results carry generation and central session rejection hides protected data without retry",async()=>{
 for(const [status,code] of [[401,"SESSION_INVALID"],[409,"SESSION_CHANGED"]]){
  const f=fixture();const ready=await f.controller.restore();
  f.reply(()=>json({success:true,vehicles:[]}));
  const result=await f.controller.requestBusiness({path:"/api/tenant/vehicles"});
  assert.equal(f.controller.isCurrent(result.generation),true);
  assert.equal(f.calls[1].options.headers.get("X-FMR-Session-Version"),version);
  f.reply(()=>json({code},status));
  await assert.rejects(f.controller.requestBusiness({path:"/api/tenant/vehicles"}),errorCode("SESSION_REVALIDATION_REQUIRED"));
  assert.equal(f.controller.getSnapshot().profile,null);assert.equal(f.controller.getSnapshot().status,"session-changed");
  assert.equal(f.controller.isCurrent(ready.generation),false);assert.equal(f.calls.length,3);
 }
});
test("ordinary business conflict does not invalidate the current session",async()=>{
 const f=fixture();await f.controller.restore();f.reply(()=>json({code:"RECORD_CONFLICT"},409));
 const result=await f.controller.requestBusiness({path:"/api/tenant/trips",method:"POST",json:{purpose:"Test"}});
 assert.equal(result.code,"RECORD_CONFLICT");assert.equal(f.controller.isCurrent(result.generation),true);
});
test("context invalidation aborts outstanding business requests and stale data cannot commit",async()=>{
 const f=fixture();const ready=await f.controller.restore();
 let release;const pending=new Promise(resolve=>{release=resolve;});f.reply(()=>pending);
 const result=f.controller.requestBusiness({path:"/api/tenant/vehicles"});
 f.controller.invalidate();
 assert.equal(f.calls[1].options.signal.aborted,true);
 release(json({success:true,vehicles:[]}));
 await assert.rejects(result,errorCode("STALE_RESPONSE"));
 assert.equal(f.controller.isCurrent(ready.generation),false);
});
test("snapshot subscribers see transitions; reentrant invalidation does not start a stale request",async()=>{
 const f=fixture();const seen=[];
 const unsubscribe=f.controller.subscribe(()=>seen.push(f.controller.getSnapshot().status));
 const bad=f.controller.subscribe(()=>{throw Error("observer");});
 await f.controller.restore();unsubscribe();bad();f.controller.invalidate();
 assert.deepEqual(seen,["checking","authenticated"]);
 const g=fixture();const stop=g.controller.subscribe(()=>{if(g.controller.getSnapshot().status==="checking")g.controller.invalidate();});
 await g.controller.restore();stop();
 assert.equal(g.controller.getSnapshot().status,"locked");assert.equal(g.calls.length,0);
});

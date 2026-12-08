import {test} from "node:test";
import assert from "node:assert/strict";
import {createCookieSessionController} from "../src/services/cookie-session.js";

const firstVersion="12345678-1234-4321-9876-123456789abc",newVersion="12345678-1234-4321-9876-123456789abd";
const csrf="A".repeat(43),newCsrf="B".repeat(42)+"E";
const profile={firstname:"Synthetic",lastname:null,role:"Driver",organizationId:"2",membershipId:"3",employeeId:"D-1"};
const auth={success:true,profile,sessionVersion:firstVersion,csrfToken:csrf,expiresAt:"2026-12-08T18:00:00.000Z",lastActivityAt:"2026-12-08T10:00:00.000Z"};
const next={...auth,sessionVersion:newVersion,csrfToken:newCsrf};
const credentials={email:"synthetic@example.test",password:"synthetic-only",organizationId:"2"};
const registration={firstname:"Test",lastname:"Employee",employeeId:"D-1",gender:"Male",email:"test@example.test",password:"synthetic-only"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
const err=code=>e=>e.code===code;
function fixture({mode="tenant"}={}){
 const calls=[];let reply=()=>json({code:"SESSION_INVALID"},401);
 const controller=createCookieSessionController({mode,fetchImpl:async(path,options)=>{calls.push({path,options});return reply(path,options);}});
 return {controller,calls,reply:fn=>{reply=fn;}};
}
test("login is gated by initial server bootstrap and validates input before sending",async()=>{
 const f=fixture();
 await assert.rejects(f.controller.signIn(credentials),err("SESSION_REVALIDATION_REQUIRED"));
 await f.controller.restore();
 await assert.rejects(f.controller.signIn({...credentials,role:"admin"}),err("INVALID_LOGIN_INPUT"));
 await assert.rejects(f.controller.signIn({...credentials,organizationId:"01"}),err("INVALID_LOGIN_INPUT"));
 assert.equal(f.calls.length,1);
});
test("successful login requires matching /me confirmation and exposes only projected profile",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(()=>json(next));
 const pending=f.controller.signIn(credentials);
 assert.equal(f.controller.getSnapshot().status,"signing-in");
 assert.equal(f.controller.getSnapshot().profile,null);
 await assert.rejects(f.controller.requestBusiness({path:"/api/tenant/vehicles"}),err("SESSION_REQUIRED"));
 const result=await pending;
 assert.equal(result.confirmed,true);assert.equal(f.controller.isCurrent(result.generation),true);
 assert.deepEqual(f.calls.map(c=>c.path),["/api/tenant/auth/me","/api/tenant/auth/login","/api/tenant/auth/me"]);
 assert.equal(f.calls[1].options.headers.get("X-FMR-Request"),"1");
 assert.equal(f.calls[1].options.headers.get("Authorization"),null);
 assert.equal(Object.hasOwn(result,"data"),false);
 assert.equal(Object.hasOwn(f.controller.getSnapshot(),"csrfToken"),false);
});
test("rotation sends previous session proof but requires a fresh session version",async()=>{
 const f=fixture();f.reply(()=>json(auth));await f.controller.restore();
 f.reply(()=>json(next));assert.equal((await f.controller.signIn(credentials)).confirmed,true);
 assert.equal(f.calls[1].options.headers.get("X-FMR-Session-Version"),firstVersion);
 assert.equal(f.calls[1].options.headers.get("X-FMR-CSRF"),csrf);
 await assert.rejects(f.controller.signIn(credentials),err("LOGIN_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"login-unconfirmed");
});
test("wrong tenant, missing cookie confirmation, or changed session cannot authenticate",async()=>{
 for(const [issued,confirmation] of [[next,json(auth)],[next,json({code:"SESSION_INVALID"},401)],[{...next,profile:{...profile,organizationId:"9"}},json(next)],[{...next,token:"synthetic"},json(next)]]){
  const f=fixture();await f.controller.restore();
  f.reply(path=>path.endsWith("/login")?json(issued):confirmation);
  await assert.rejects(f.controller.signIn(credentials),err("LOGIN_UNCONFIRMED"));
  assert.equal(f.controller.getSnapshot().profile,null);
  assert.equal((await f.controller.restore()).status,"login-unconfirmed");
 }
});
test("failed credentials and throttle do not grant access; unknown outcome locks without retry",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(()=>json({code:"INVALID_CREDENTIALS",message:"private"},401));
 const denied=await f.controller.signIn(credentials);assert.equal(denied.confirmed,false);assert.equal(denied.status,401);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 f.reply(()=>new Response(JSON.stringify({code:"AUTH_THROTTLED"}),{status:429,headers:{"Content-Type":"application/json","Retry-After":"20"}}));
 assert.equal((await f.controller.signIn(credentials)).retryAfter,20);
 f.reply(()=>{throw Error("synthetic network failure");});
 await assert.rejects(f.controller.signIn(credentials),err("LOGIN_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"login-unconfirmed");assert.equal(f.calls.length,4);
});
test("failed reauthentication never restores previous protected UI",async()=>{
 const f=fixture();f.reply(()=>json(auth));await f.controller.restore();
 f.reply(()=>json({code:"INVALID_CREDENTIALS"},401));
 assert.equal((await f.controller.signIn(credentials)).confirmed,false);
 assert.equal(f.controller.getSnapshot().status,"locked");assert.equal(f.controller.getSnapshot().profile,null);
});
test("concurrent login is refused; invalidation does not free mutation lock early",async()=>{
 const f=fixture();await f.controller.restore();
 let release;const response=new Promise(resolve=>{release=resolve;});f.reply(()=>response);
 const pending=f.controller.signIn(credentials);
 await Promise.resolve();
 await assert.rejects(f.controller.signIn(credentials),err("AUTH_OPERATION_BUSY"));
 f.controller.invalidate();assert.equal(f.calls[1].options.signal.aborted,true);
 await assert.rejects(f.controller.signIn(credentials),err("AUTH_OPERATION_BUSY"));
 assert.equal((await f.controller.restore({explicit:true})).status,"locked");
 release(json(next));await assert.rejects(pending,err("STALE_RESPONSE"));
 assert.equal(f.controller.getSnapshot().status,"locked");assert.equal(f.calls.length,2);
});
test("legacy registration is fixed pending-account flow with no session adoption",async()=>{
 const f=fixture({mode:"legacy"});await f.controller.restore();f.reply(()=>json({success:true,message:"User added"},201));
 const pending=f.controller.register(registration);
 assert.equal(f.controller.getSnapshot().status,"registering");
 const result=await pending;assert.equal(result.pendingApproval,true);
 assert.equal(f.calls[1].path,"/register");assert.equal(f.calls[1].options.headers.get("X-FMR-Request"),"1");
 assert.deepEqual(JSON.parse(f.calls[1].options.body),registration);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 assert.equal(f.controller.getSnapshot().profile,null);
});
test("registration rejects role injection and tenant self-registration",async()=>{
 const f=fixture({mode:"legacy"});await f.controller.restore();
 await assert.rejects(f.controller.register({...registration,role:"admin"}),err("INVALID_REGISTRATION_INPUT"));assert.equal(f.calls.length,1);
 const g=fixture();await g.controller.restore();await assert.rejects(g.controller.register(registration),err("REGISTRATION_UNAVAILABLE"));assert.equal(g.calls.length,1);
});
test("registration conflicts stay anonymous; malformed success or timeout is unconfirmed",async()=>{
 const f=fixture({mode:"legacy"});await f.controller.restore();f.reply(()=>json({code:"REGISTRATION_CONFLICT"},409));
 assert.equal((await f.controller.register(registration)).pendingApproval,false);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 f.reply(()=>json({success:true,message:"Unexpected",token:"synthetic"},201));
 await assert.rejects(f.controller.register(registration),err("REGISTRATION_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"locked");assert.equal(f.calls.length,3);
});

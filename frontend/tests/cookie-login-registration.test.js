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
function fixture({mode="tenant",getAssertion,coordination,lifecycle}={}){
 const calls=[];let reply=()=>json({code:"SESSION_INVALID"},401);
 const controller=createCookieSessionController({mode,getAssertion,coordination,lifecycle,fetchImpl:async(path,options)=>{calls.push({path,options});return reply(path,options);}});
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

const privilege={...next,profile:{...profile,role:"admin"}};
const challenge={success:true,operationId:firstVersion,preauthCredential:csrf,sourceBinding:newCsrf,publicKey:{
 challenge:csrf,rpId:"localhost",timeout:120000,userVerification:"required",allowCredentials:[{type:"public-key",id:"A".repeat(43)}]
}};
test("privileged sign-in binds browser proof to fixed endpoints and confirms server profile",async()=>{
 const f=fixture({getAssertion:async options=>{assert.equal(options.userVerification,"required");return {id:"synthetic-proof"};}});
 await f.controller.restore();
 f.reply(path=>json(path.endsWith("/begin")?challenge:privilege));
 const result=await f.controller.signInPrivileged(credentials);
 assert.equal(result.confirmed,true);assert.equal(f.controller.getSnapshot().profile.role,"admin");
 assert.deepEqual(f.calls.map(c=>c.path),["/api/tenant/auth/me","/api/tenant/auth/privileged/begin","/api/tenant/auth/privileged/complete","/api/tenant/auth/me"]);
 const complete=f.calls[2].options;
 assert.equal(complete.headers.get("Authorization"),null);assert.equal(complete.headers.get("X-FMR-Request"),"1");
 assert.deepEqual(JSON.parse(complete.body),{operationId:firstVersion,preauthCredential:csrf,sourceBinding:newCsrf,response:{id:"synthetic-proof"}});
 assert.equal(Object.hasOwn(f.controller.getSnapshot(),"preauthCredential"),false);
});
test("malformed privileged challenge is rejected without invoking browser or completion",async()=>{
 let called=false;const f=fixture({getAssertion:async()=>{called=true;throw Error("unexpected");}});
 await f.controller.restore();f.reply(()=>json({...challenge,publicKey:{...challenge.publicKey,rpId:"foreign.example"}}));
 await assert.rejects(f.controller.signInPrivileged(credentials),err("PRIVILEGED_ASSERTION_UNCONFIRMED"));
 assert.equal(called,false);assert.equal(f.calls.length,2);assert.equal(f.controller.getSnapshot().profile,null);
});
test("privileged sign-in refuses a Driver source or Driver outcome",async()=>{
 const f=fixture();f.reply(()=>json(auth));await f.controller.restore();
 await assert.rejects(f.controller.signInPrivileged(credentials),err("SESSION_REVALIDATION_REQUIRED"));assert.equal(f.calls.length,1);
 const g=fixture({getAssertion:async()=>({id:"synthetic-proof"})});await g.controller.restore();
 g.reply(path=>json(path.endsWith("/begin")?challenge:next));
 await assert.rejects(g.controller.signInPrivileged(credentials),err("LOGIN_UNCONFIRMED"));
 assert.equal(g.controller.getSnapshot().status,"login-unconfirmed");assert.equal(g.calls.length,3);
});
test("privileged cancellation and invalidation never submit a stale challenge",async()=>{
 const f=fixture({getAssertion:async()=>{throw Error("cancelled");}});await f.controller.restore();f.reply(()=>json(challenge));
 await assert.rejects(f.controller.signInPrivileged(credentials),err("PRIVILEGED_ASSERTION_UNCONFIRMED"));
 assert.equal(f.calls.length,2);assert.equal(f.controller.getSnapshot().status,"anonymous");
 let release,started;const ready=new Promise(ok=>{started=ok;});
 const g=fixture({getAssertion:()=>{started();return new Promise(ok=>{release=ok;});}});
 await g.controller.restore();g.reply(()=>json(challenge));
 const signing=g.controller.signInPrivileged(credentials);await ready;g.controller.invalidate();release({id:"synthetic"});
 await assert.rejects(signing,err("STALE_RESPONSE"));assert.equal(g.calls.length,2);
});
test("logout revocation sends exact version and CSRF then independently confirms anonymous",async()=>{
 const f=fixture();f.reply(()=>json(auth));const before=await f.controller.restore();
 f.reply(path=>path.endsWith("/logout")?new Response(null,{status:204}):json({code:"SESSION_INVALID"},401));
 const pending=f.controller.signOut();assert.equal(f.controller.getSnapshot().status,"signing-out");assert.equal(f.controller.getSnapshot().profile,null);
 assert.equal((await pending).confirmed,true);assert.equal(f.controller.isCurrent(before.generation),false);
 assert.equal(f.calls[1].options.headers.get("X-FMR-Session-Version"),firstVersion);assert.equal(f.calls[1].options.headers.get("X-FMR-CSRF"),csrf);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
});
test("unconfirmed logout never silently reopens protected UI or retries",async()=>{
 const f=fixture();f.reply(()=>json(auth));await f.controller.restore();
 f.reply(path=>path.endsWith("/logout")?new Response(null,{status:204}):json(next));
 await assert.rejects(f.controller.signOut(),err("LOGOUT_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"logout-unconfirmed");assert.equal(f.controller.getSnapshot().profile,null);
 await f.controller.restore();assert.equal(f.calls.length,3);
 await assert.rejects(f.controller.requestBusiness({path:"/api/tenant/employees"}),err("SESSION_REQUIRED"));
});
test("recovery stays anonymous and never exposes a token or account eligibility",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(()=>json({success:true,message:"If eligible, instructions will be sent."},202));
 const result=await f.controller.requestRecovery({email:credentials.email});
 assert.equal(result.status,202);assert.equal(Object.hasOwn(result,"data"),false);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 assert.equal(f.calls[1].path,"/api/tenant/auth/recovery/request");assert.equal(f.calls[1].options.headers.get("X-FMR-Request"),"1");
 f.reply(()=>json({success:true,message:"Unexpected",token:csrf},202));
 await assert.rejects(f.controller.requestRecovery({email:credentials.email}),err("RECOVERY_UNCONFIRMED"));
});
test("password reset verifies anonymous state and sends token only in body; uncertain outcome locks",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(path=>path.endsWith("/consume")?new Response(null,{status:204}):json({code:"SESSION_INVALID"},401));
 assert.equal((await f.controller.resetPassword({token:csrf,newPassword:"synthetic reset password"})).confirmed,true);
 assert.equal(f.calls[1].path,"/api/tenant/auth/recovery/consume");
 assert.deepEqual(JSON.parse(f.calls[1].options.body),{token:csrf,newPassword:"synthetic reset password"});
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 f.reply(path=>path.endsWith("/consume")?new Response(null,{status:204}):json(next));
 await assert.rejects(f.controller.resetPassword({token:csrf,newPassword:"synthetic reset password"}),err("RECOVERY_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"locked");
});


// Deterministic stand-in for origin-wide browser Web Locks and BroadcastChannel.
// Real browser verification is separate; these assertions target ordering.
function sharedCoordination(){
 const channels=new Set();let exclusive=false,shared=0;
 class Channel{
  constructor(name){assert.equal(name,"fmr-session-boundary-v1");channels.add(this);}
  postMessage(data){assert.equal(data,"invalidate-session");for(const other of channels)if(other!==this)queueMicrotask(()=>other.onmessage?.({data}));}
  close(){channels.delete(this);}
 }
 const locks={async request(name,{mode,ifAvailable},work){
  assert.equal(name,"fmr-session-cookie-v1");assert.equal(ifAvailable,true);
  if(exclusive||(mode==="exclusive"&&shared))return work(null);
  if(mode==="exclusive")exclusive=true;else shared++;
  try{return await work({name,mode});}finally{if(mode==="exclusive")exclusive=false;else shared--;}
 }};
 return {locks,Channel};
}
test("cross-controller logout locks other UI before outgoing mutation finishes",async()=>{
 const coordination=sharedCoordination(),a=fixture({coordination}),b=fixture({coordination});
 a.reply(()=>json(auth));b.reply(()=>json(auth));await a.controller.restore();const old=await b.controller.restore();
 let entered,release;const started=new Promise(ok=>{entered=ok;});
 a.reply(path=>path.endsWith("/logout")?new Promise(ok=>{release=()=>ok(new Response(null,{status:204}));entered();}):json({code:"SESSION_INVALID"},401));
 const pending=a.controller.signOut();await started;await Promise.resolve();
 assert.equal(b.controller.getSnapshot().status,"session-changed");assert.equal(b.controller.isCurrent(old.generation),false);
 await assert.rejects(b.controller.requestBusiness({path:"/api/tenant/vehicles"}),err("SESSION_REQUIRED"));
 assert.equal((await b.controller.restore({explicit:true})).status,"unavailable");assert.equal(b.calls.length,1);
 release();assert.equal((await pending).confirmed,true);
 b.reply(()=>json({code:"SESSION_INVALID"},401));assert.equal((await b.controller.restore({explicit:true})).status,"anonymous");
 a.controller.dispose();b.controller.dispose();
});
test("two anonymous controllers cannot overlap cookie mutations or retry the loser",async()=>{
 const coordination=sharedCoordination(),a=fixture({coordination}),b=fixture({coordination});
 await a.controller.restore();await b.controller.restore();
 let release;const wait=new Promise(ok=>{release=ok;});
 a.reply(async path=>{if(path.endsWith("/login"))await wait;return json(next);});
 b.reply(()=>json(next));
 const first=a.controller.signIn(credentials),second=b.controller.signIn(credentials);
 await assert.rejects(second,e=>["AUTH_OPERATION_BUSY","STALE_RESPONSE"].includes(e.code));
 assert.equal(b.calls.length,1);assert.equal(b.controller.getSnapshot().profile,null);
 release();assert.equal((await first).confirmed,true);
 a.controller.dispose();b.controller.dispose();
});
test("a shared protected request excludes a competing cookie mutation",async()=>{
 const coordination=sharedCoordination(),a=fixture({coordination}),b=fixture({coordination});
 a.reply(()=>json(auth));b.reply(()=>json(auth));await a.controller.restore();await b.controller.restore();
 let entered,release;const started=new Promise(ok=>{entered=ok;});a.reply(()=>new Promise(ok=>{release=()=>ok(json({success:true,vehicles:[]}));entered();}));
 const pending=a.controller.requestBusiness({path:"/api/tenant/vehicles"});await started;
 await assert.rejects(b.controller.signOut(),err("AUTH_OPERATION_BUSY"));assert.equal(b.calls.length,1);
 assert.equal(b.controller.getSnapshot().profile,null);release();assert.equal((await pending).ok,true);
 a.controller.dispose();b.controller.dispose();
});
test("unavailable browser coordination fails closed without network or local fallback",async()=>{
 const f=fixture({coordination:{locks:{},Channel:class{}}});
 assert.equal((await f.controller.restore()).status,"unavailable");assert.equal(f.calls.length,0);
 await assert.rejects(f.controller.signIn(credentials),err("SESSION_REVALIDATION_REQUIRED"));
 f.controller.dispose();assert.equal(f.controller.getSnapshot().profile,null);
});

function browserLifecycle(){
 const document=new EventTarget(),window=new EventTarget();
 document.visibilityState="visible";
 function visibility(value){document.visibilityState=value;document.dispatchEvent(new Event("visibilitychange"));}
 return {document,window,visibility,hidePage:()=>window.dispatchEvent(new Event("pagehide")),showPage:()=>window.dispatchEvent(new Event("pageshow"))};
}
test("hidden page discards protected state and only resumes the exact same authority",async()=>{
 const lifecycle=browserLifecycle(),f=fixture({lifecycle});f.reply(()=>json(auth));
 const original=await f.controller.restore();
 lifecycle.visibility("hidden");
 assert.equal(f.controller.getSnapshot().status,"suspended");
 assert.equal(f.controller.getSnapshot().profile,null);
 assert.equal(f.controller.isCurrent(original.generation),false);
 await assert.rejects(f.controller.requestBusiness({path:"/api/tenant/vehicles"}),err("SESSION_REQUIRED"));
 assert.equal((await f.controller.restore({explicit:true})).status,"suspended");
 assert.equal(f.calls.length,1);
 let release;f.reply(()=>new Promise(ok=>{release=()=>ok(json(auth));}));
 lifecycle.visibility("visible");
 assert.equal(f.controller.getSnapshot().status,"checking");
 assert.equal(f.controller.getSnapshot().profile,null);
 const pending=f.controller.restore();await Promise.resolve();
 release();const confirmed=await pending;
 assert.equal(confirmed.status,"authenticated");
 assert.equal(f.controller.isCurrent(original.generation),false);
 assert.equal(f.calls.length,2);f.controller.dispose();
});
test("restored page never silently adopts a replacement or changed absolute lifetime",async()=>{
 for(const replacement of [next,{...auth,expiresAt:"2026-12-08T17:00:00.000Z"}]){
  const lifecycle=browserLifecycle(),f=fixture({lifecycle});f.reply(()=>json(auth));await f.controller.restore();
  lifecycle.hidePage();assert.equal(f.controller.getSnapshot().status,"suspended");
  f.reply(()=>json(replacement));lifecycle.showPage();
  assert.equal((await f.controller.restore()).status,"session-changed");
  assert.equal(f.controller.getSnapshot().profile,null);
  assert.equal((await f.controller.restore()).status,"session-changed");
  assert.equal(f.calls.length,2);f.controller.dispose();
 }
});
test("a protected response arriving after suspension cannot update the foreground",async()=>{
 const lifecycle=browserLifecycle(),f=fixture({lifecycle});f.reply(()=>json(auth));await f.controller.restore();
 let entered,release;const started=new Promise(ok=>{entered=ok;});
 f.reply(()=>new Promise(ok=>{release=()=>ok(json({success:true,vehicles:[]}));entered();}));
 const pending=f.controller.requestBusiness({path:"/api/tenant/vehicles"});await started;
 lifecycle.visibility("hidden");assert.equal(f.calls[1].options.signal.aborted,true);
 release();await assert.rejects(pending,err("STALE_RESPONSE"));
 f.reply(()=>json({code:"SESSION_INVALID"},401));lifecycle.visibility("visible");
 assert.equal((await f.controller.restore()).status,"anonymous");
 assert.equal(f.controller.getSnapshot().profile,null);assert.equal(f.calls.length,3);f.controller.dispose();
});
test("suspending an authentication mutation locks uncertain authority without retry or implicit restoration",async()=>{
 const lifecycle=browserLifecycle(),f=fixture({lifecycle});await f.controller.restore();
 let entered,release;const started=new Promise(ok=>{entered=ok;});
 f.reply(()=>new Promise(ok=>{release=()=>ok(json(next));entered();}));
 const signing=f.controller.signIn(credentials);await started;
 lifecycle.hidePage();assert.equal(f.controller.getSnapshot().status,"locked");assert.equal(f.calls[1].options.signal.aborted,true);
 lifecycle.showPage();assert.equal((await f.controller.restore()).status,"locked");
 release();await assert.rejects(signing,err("STALE_RESPONSE"));
 assert.equal((await f.controller.restore()).status,"locked");assert.equal(f.calls.length,2);
 f.controller.dispose();lifecycle.hidePage();lifecycle.showPage();assert.equal(f.calls.length,2);
});

const invitedInput={invitationId:firstVersion,secret:csrf,firstname:"Synthetic",lastname:"Invited",password:"synthetic invitation password"};
const pendingRegistration={success:true,registration:{ok:true,invitationId:firstVersion,organizationId:"2",membershipId:"3",status:"pending"}};
const verifiedEmail={success:true,verification:{ok:true,organizationId:"2",membershipId:"3",accountStatus:"approved",membershipStatus:"pending"}};
const emailInput={challengeId:newVersion,secret:newCsrf};
test("invited registration uses only the fixed anonymous claim endpoint and confirms no session",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(path=>path.endsWith("/registration")?json(pendingRegistration,201):json({code:"SESSION_INVALID"},401));
 const result=await f.controller.registerInvited(invitedInput);
 assert.equal(result.pendingApproval,true);assert.equal(result.emailVerificationRequired,true);
 assert.equal(Object.hasOwn(result,"data"),false);assert.equal(f.controller.getSnapshot().status,"anonymous");
 assert.equal(f.controller.getSnapshot().profile,null);assert.equal(f.calls.length,3);
 assert.equal(f.calls[1].path,"/api/tenant/onboarding/registration");
 assert.equal(f.calls[1].options.headers.get("X-FMR-Request"),"1");
 assert.equal(f.calls[1].options.headers.get("X-FMR-CSRF"),null);
 assert.deepEqual(JSON.parse(f.calls[1].options.body),invitedInput);
 assert.equal(f.calls[2].path,"/api/tenant/auth/me");
});
test("invited registration refuses role injection, malformed credential, over-limit bcrypt and authenticated callers",async()=>{
 const f=fixture();await f.controller.restore();
 for(const input of [{...invitedInput,role:"admin"},{...invitedInput,secret:"invalid"},{...invitedInput,password:"x".repeat(73)}])
  await assert.rejects(f.controller.registerInvited(input),err("INVALID_REGISTRATION_INPUT"));
 assert.equal(f.calls.length,1);
 f.reply(()=>json(auth));await f.controller.restore({explicit:true});
 await assert.rejects(f.controller.registerInvited(invitedInput),err("SESSION_REVALIDATION_REQUIRED"));
 await assert.rejects(f.controller.verifyEmail(emailInput),err("SESSION_REVALIDATION_REQUIRED"));
 assert.equal(f.calls.length,2);
});
test("email verification confirms only pending membership and cannot adopt credentials",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(path=>path.endsWith("/verification")?json(verifiedEmail):json({code:"SESSION_INVALID"},401));
 const result=await f.controller.verifyEmail(emailInput);
 assert.equal(result.emailVerified,true);assert.equal(result.pendingApproval,true);
 assert.equal(f.controller.getSnapshot().status,"anonymous");assert.equal(f.controller.getSnapshot().profile,null);
 assert.deepEqual(JSON.parse(f.calls[1].options.body),emailInput);
 assert.equal(f.calls[1].path,"/api/tenant/onboarding/verification");
 assert.equal(f.calls[1].options.headers.get("Authorization"),null);assert.equal(f.calls.length,3);
});
test("onboarding rejects replay and locks unconfirmed or unexpected successful session state without automatic retry",async()=>{
 const f=fixture();await f.controller.restore();
 f.reply(()=>json({code:"INVITATION_REGISTRATION_DENIED"},403));
 assert.equal((await f.controller.registerInvited(invitedInput)).pendingApproval,false);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 f.reply(path=>path.endsWith("/verification")?json(verifiedEmail):json(next));
 await assert.rejects(f.controller.verifyEmail(emailInput),err("VERIFICATION_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"locked");
 assert.equal((await f.controller.restore()).status,"locked");assert.equal(f.calls.length,4);
 const g=fixture();await g.controller.restore();g.reply(()=>json({...pendingRegistration,token:"synthetic"},201));
 await assert.rejects(g.controller.registerInvited(invitedInput),err("REGISTRATION_UNCONFIRMED"));
 assert.equal(g.controller.getSnapshot().profile,null);assert.equal(g.calls.length,2);
});

test("privileged rotation sends the exact prior session proof to both endpoints and confirms fresh same authority",async()=>{
 const f=fixture({getAssertion:async()=>({id:"rotation-proof"})});f.reply(()=>json(privilege));const prior=await f.controller.restore();
 const rotated={...privilege,sessionVersion:firstVersion,csrfToken:csrf};
 f.reply(path=>json(path.endsWith("/begin")?challenge:rotated));
 const result=await f.controller.signInPrivileged(credentials);
 assert.equal(result.confirmed,true);assert.equal(f.controller.isCurrent(prior.generation),false);
 for(const i of [1,2]){
  assert.equal(f.calls[i].options.headers.get("X-FMR-Session-Version"),newVersion);
  assert.equal(f.calls[i].options.headers.get("X-FMR-CSRF"),newCsrf);
  assert.equal(f.calls[i].options.headers.get("Authorization"),null);
 }
 assert.equal(JSON.parse(f.calls[2].options.body).sourceBinding,newCsrf);
 assert.equal(f.calls[3].path,"/api/tenant/auth/me");
});
test("privileged rotation denies another tenant before networking and rejects unchanged or mismatching authority",async()=>{
 for(const issued of [privilege,{...privilege,sessionVersion:firstVersion,csrfToken:csrf,profile:{...privilege.profile,membershipId:"9"}}]){
  const f=fixture({getAssertion:async()=>({id:"rotation-proof"})});f.reply(()=>json(privilege));await f.controller.restore();
  await assert.rejects(f.controller.signInPrivileged({...credentials,organizationId:"9"}),err("SESSION_REVALIDATION_REQUIRED"));
  assert.equal(f.calls.length,1);
  f.reply(path=>json(path.endsWith("/begin")?challenge:issued));
  await assert.rejects(f.controller.signInPrivileged(credentials),err("LOGIN_UNCONFIRMED"));
  assert.equal(f.controller.getSnapshot().profile,null);
  assert.equal(f.controller.getSnapshot().status,"login-unconfirmed");
 }
});
test("privileged rotation failure and assertion cancellation never automatically re-adopt the source",async()=>{
 const f=fixture({getAssertion:async()=>{throw Error("cancelled");}});f.reply(()=>json(privilege));await f.controller.restore();
 f.reply(()=>json(challenge));
 await assert.rejects(f.controller.signInPrivileged(credentials),err("PRIVILEGED_ASSERTION_UNCONFIRMED"));
 assert.equal(f.controller.getSnapshot().status,"locked");assert.equal(f.calls.length,2);
 assert.equal((await f.controller.restore()).status,"locked");
 const g=fixture();g.reply(()=>json(privilege));await g.controller.restore();
 g.reply(()=>json({code:"INVALID_CREDENTIALS"},401));
 assert.equal((await g.controller.signInPrivileged(credentials)).confirmed,false);
 assert.equal(g.controller.getSnapshot().status,"locked");assert.equal(g.calls.length,2);
});

test("logout drains the same controller's aborted business request before acquiring exclusive browser coordination",async()=>{
 const f=fixture({coordination:sharedCoordination()});
 f.reply(()=>json(auth));await f.controller.restore();
 const before=f.controller.getSnapshot().generation;
 let entered,release;const started=new Promise(resolve=>{entered=resolve;});
 f.reply((path,options)=>{
  if(path==="/api/tenant/vehicles")return new Promise(resolve=>{release=()=>resolve(json({success:true,vehicles:[]}));entered(options.signal);});
  if(path==="/api/tenant/auth/logout"){assert.equal(options.headers.get("X-FMR-Session-Version"),firstVersion);return new Response(null,{status:204});}
  if(path==="/api/tenant/auth/me")return json({code:"SESSION_INVALID"},401);
  throw Error("Unexpected request");
 });
 const pending=f.controller.requestBusiness({path:"/api/tenant/vehicles"});
 const stale=assert.rejects(pending,err("STALE_RESPONSE"));
 const signal=await started;
 const logout=f.controller.signOut();
 assert.equal(f.controller.getSnapshot().status,"signing-out");
 assert.equal(f.controller.getSnapshot().profile,null);
 assert.equal(signal.aborted,true);
 assert.equal(f.controller.isCurrent(before),false);
 await Promise.resolve();assert.equal(f.calls.filter(c=>c.path.endsWith("/logout")).length,0);
 release();await stale;
 assert.equal((await logout).confirmed,true);
 assert.equal(f.controller.getSnapshot().status,"anonymous");
 assert.equal(f.calls.filter(c=>c.path.endsWith("/logout")).length,1);
 f.controller.dispose();
});
test("external invalidation during the local drain stops the cookie mutation",async()=>{
 const f=fixture({coordination:sharedCoordination()});f.reply(()=>json(auth));await f.controller.restore();
 let entered,release;const started=new Promise(resolve=>{entered=resolve;});
 f.reply(path=>{if(path!=="/api/tenant/vehicles")throw Error("Mutation must not reach network");return new Promise(resolve=>{release=()=>resolve(json({success:true,vehicles:[]}));entered();});});
 const pending=f.controller.requestBusiness({path:"/api/tenant/vehicles"}),stale=assert.rejects(pending,err("STALE_RESPONSE"));await started;
 const logout=f.controller.signOut(),denied=assert.rejects(logout,err("STALE_RESPONSE"));
 f.controller.invalidate();release();await stale;await denied;
 assert.equal(f.controller.getSnapshot().status,"locked");
 assert.equal(f.calls.filter(c=>c.path.endsWith("/logout")).length,0);f.controller.dispose();
});

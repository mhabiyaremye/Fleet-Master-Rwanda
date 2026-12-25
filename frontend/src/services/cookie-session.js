import {createCookieApiClient,CookieApiError} from "./cookie-api.js";

const roles=new Set(["admin","Fleet Manager","Finance Manager","Driver"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CSRF=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const eightHours=8*60*60*1000;
const tenMinutes=10*60*1000;
const fail=code=>{throw new CookieApiError(code);};
const record=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const exactKeys=(value,keys)=>record(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const validId=value=>typeof value==="string"&&/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
const name=value=>value===null||(typeof value==="string"&&value.length<=256);
function date(value){
 if(typeof value!=="string"||!Number.isFinite(Date.parse(value)))fail("AUTH_CONTRACT_MISMATCH");
 const time=Date.parse(value);
 if(new Date(time).toISOString()!==value)fail("AUTH_CONTRACT_MISMATCH");
 return time;
}
function validateProfileResponse(mode,data){
 const fields=["success","profile","sessionVersion","csrfToken","expiresAt","lastActivityAt"];
 const profileFields=["firstname","lastname","role",...(mode==="tenant"?["organizationId","membershipId","employeeId"]:[])];
 if(!exactKeys(data,fields)||data.success!==true||!exactKeys(data.profile,profileFields)||
    typeof data.sessionVersion!=="string"||!UUID.test(data.sessionVersion)||
    typeof data.csrfToken!=="string"||!CSRF.test(data.csrfToken))fail("AUTH_CONTRACT_MISMATCH");
 const p=data.profile;
 if(!roles.has(p.role)||!name(p.firstname)||!name(p.lastname))fail("AUTH_CONTRACT_MISMATCH");
 if(mode==="tenant"&&(!validId(p.organizationId)||!validId(p.membershipId)||
    typeof p.employeeId!=="string"||!p.employeeId.trim()||p.employeeId.length>256))fail("AUTH_CONTRACT_MISMATCH");
 const absolute=date(data.expiresAt),activity=date(data.lastActivityAt);
 if(absolute<=activity||absolute-activity>eightHours)fail("AUTH_CONTRACT_MISMATCH");
 // Server is authoritative about current time. These times are UI hints only.
 const profile=Object.freeze({firstname:p.firstname,lastname:p.lastname,role:p.role,
    ...(mode==="tenant"?{organizationId:p.organizationId,membershipId:p.membershipId,employeeId:p.employeeId}:{})});
 return Object.freeze({profile,sessionVersion:data.sessionVersion,csrfToken:data.csrfToken,
    expiresAt:data.expiresAt,lastActivityAt:data.lastActivityAt,
    effectiveExpiryAt:new Date(Math.min(absolute,activity+tenMinutes)).toISOString()});
}
function sameAuthority(a,b){
 return a.sessionVersion===b.sessionVersion&&a.csrfToken===b.csrfToken&&
   ["role","organizationId","membershipId","employeeId"].every(k=>a.profile[k]===b.profile[k]);
}

// Disposable localhost WebAuthn contract. No bearer-token or fallback login.
const validCredentialId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{22,1024}$/.test(value);
const bytes=value=>Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(value.length/4)*4,"=")),c=>c.charCodeAt(0));
const encode=value=>btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function validateAttempt(value){
 if(!exactKeys(value,["success","operationId","preauthCredential","sourceBinding","publicKey"])||value.success!==true||
   typeof value.operationId!=="string"||!UUID.test(value.operationId)||typeof value.preauthCredential!=="string"||!CSRF.test(value.preauthCredential)||typeof value.sourceBinding!=="string"||!CSRF.test(value.sourceBinding))fail("AUTH_CONTRACT_MISMATCH");
 const p=value.publicKey;
 if(!exactKeys(p,["challenge","rpId","timeout","userVerification","allowCredentials"])||
   typeof p.challenge!=="string"||!CSRF.test(p.challenge)||p.rpId!=="localhost"||p.timeout!==120000||
   p.userVerification!=="required"||!Array.isArray(p.allowCredentials)||p.allowCredentials.length!==1||
   !exactKeys(p.allowCredentials[0],["type","id"])||p.allowCredentials[0].type!=="public-key"||!validCredentialId(p.allowCredentials[0].id))
  fail("AUTH_CONTRACT_MISMATCH");
 return {operationId:value.operationId,preauthCredential:value.preauthCredential,sourceBinding:value.sourceBinding,publicKey:{...p,allowCredentials:p.allowCredentials.map(x=>({...x}))}};
}
async function browserAssertion(options,signal){
 if(globalThis.isSecureContext!==true||typeof globalThis.navigator?.credentials?.get!=="function")fail("AUTHENTICATOR_UNAVAILABLE");
 const publicKey={...options,challenge:bytes(options.challenge),allowCredentials:options.allowCredentials.map(x=>({...x,id:bytes(x.id)}))};
 const credential=await globalThis.navigator.credentials.get({publicKey,signal});
 if(!credential||credential.type!=="public-key"||!credential.response)fail("ASSERTION_UNAVAILABLE");
 const r=credential.response;
 return {id:credential.id,rawId:encode(credential.rawId),type:credential.type,clientExtensionResults:credential.getClientExtensionResults(),
  response:{clientDataJSON:encode(r.clientDataJSON),authenticatorData:encode(r.authenticatorData),signature:encode(r.signature),userHandle:r.userHandle?encode(r.userHandle):null}};
}

// Both application modes use the same host cookie. Share a single origin-scoped
// lock name; never send credentials, profiles or session versions across tabs.
// A message can only invalidate UI, never authorize it. No persisted state.
function sessionCoordination(invalidate,override){
 if(typeof window==="undefined"&&override===undefined){
  // Node unit-test context. Browser callers never silently fall back.
  return {run:(_mode,work)=>work(),close(){}};
 }
 let channel,closed=false;
 const locks=override?.locks??globalThis.navigator?.locks,Channel=override?.Channel??globalThis.BroadcastChannel;
 try{
  if(typeof locks?.request!=="function"||typeof Channel!=="function")throw Error("Coordination unavailable");
  channel=new Channel("fmr-session-boundary-v1");
  channel.onmessage=event=>{if(!closed&&event.data==="invalidate-session")invalidate();};
 }catch{closed=true;try{channel?.close();}catch{/* fail closed */}}
 return {
  async run(mode,work){
   if(closed)fail("SESSION_COORDINATION_UNAVAILABLE");
   let entered=false;
   try{
    return await locks.request("fmr-session-cookie-v1",{mode,ifAvailable:true},async lock=>{
     if(!lock||closed)fail("AUTH_OPERATION_BUSY");
     if(mode==="exclusive"){
      try{channel.postMessage("invalidate-session");}catch{fail("SESSION_COORDINATION_UNAVAILABLE");}
     }
     entered=true;
     return work();
    });
   }catch(error){
    if(entered||error instanceof CookieApiError)throw error;
    fail("SESSION_COORDINATION_UNAVAILABLE");
   }
  },
  close(){closed=true;try{if(channel){channel.onmessage=null;channel.close();}}catch{/* local state remains invalidated */}}
 };
}

/** Inactive, per-browser-app controller for server profile restoration and
 * protected requests. Public snapshots omit CSRF and transport proof. Nothing
 * is persisted. Sign-in is serialized within this controller and confirmed
 * by /me. Browser coordination serializes cookie mutations with other candidate
 * controllers. Browser lifecycle transitions hide prior authority and recheck
 * the same session before reopening. Full product UI wiring remains a gate.
 * Consumers must check isCurrent immediately before applying business data. */
export function createCookieSessionController({mode,fetchImpl,getAssertion=browserAssertion,coordination,lifecycle}={}){
 if(!["tenant","legacy"].includes(mode)||typeof getAssertion!=="function")fail("INVALID_CLIENT_CONFIGURATION");
 let generation=0,abort=new AbortController(),proof=null,anchor=null,flight=null,mutation=null;
 const lifecycleDocument=lifecycle?.document??globalThis.document,lifecycleWindow=lifecycle?.window??globalThis.window;
 let pageHidden=false,disposed=false;
 const foreground=()=>!disposed&&!pageHidden&&(!lifecycleDocument||lifecycleDocument.visibilityState==="visible");
 let view=Object.freeze({status:"initial",generation,profile:null,expiresAt:null,lastActivityAt:null,effectiveExpiryAt:null});
 const listeners=new Set(),localBusiness=new Set();
 const client=createCookieApiClient({mode,fetchImpl,getContext:()=>({
  generation,sessionVersion:proof?.sessionVersion??null,csrfToken:proof?.csrfToken??null,signal:abort.signal
 })});
 const getSnapshot=()=>view;
 function notify(){
  for(const listener of [...listeners]){
   // Observer errors must not prevent auth state invalidation or other observers.
   try{listener();}catch{/* deliberately no raw error logging */}
  }
 }
 function advance(status,next=null,transportProof=next){
  if(status==="authenticated"&&!foreground()){status="locked";next=null;transportProof=null;}
  const old=abort;
  generation+=1;abort=new AbortController();proof=transportProof;
  view=Object.freeze({status,generation,profile:next?.profile??null,expiresAt:next?.expiresAt??null,
   lastActivityAt:next?.lastActivityAt??null,effectiveExpiryAt:next?.effectiveExpiryAt??null});
  old.abort();
  notify();
 }
 function subscribe(listener){
  if(typeof listener!=="function")throw new TypeError("Invalid session observer");
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
 }
 const isCurrent=value=>foreground()&&view.status==="authenticated"&&generation===value;
 const coordinator=sessionCoordination(()=>{flight=null;advance("session-changed");},coordination);
 function invalidate(){
  // Explicit local lock, not server logout. A later deliberate restoration
  // is necessary; a background focus check must not reopen protected UI.
  anchor=null;flight=null;advance("locked");
 }
 function suspend(){
  if(disposed)return;
  // A cookie mutation may have reached the server. Do not automatically
  // restore after interrupting it, even if the previous authority was known.
  if(mutation){if(view.status!=="locked"&&view.status!=="session-changed"){
   flight=null;advance("locked");
  }return;}
  if(view.status==="authenticated"||view.status==="checking"){
   flight=null;advance(anchor?"suspended":"locked");
  }
 }
 function resume(){
  // Only a previously confirmed authority may be revalidated implicitly.
  // Cross-tab invalidation or uncertain mutations still require explicit input.
  if(foreground()&&view.status==="suspended")void restore();
 }
 function visibilityChanged(){if(foreground())resume();else suspend();}
 function pageHide(){pageHidden=true;suspend();}
 function pageShow(){pageHidden=false;visibilityChanged();}
 lifecycleDocument?.addEventListener("visibilitychange",visibilityChanged);
 lifecycleWindow?.addEventListener("pagehide",pageHide);
 lifecycleWindow?.addEventListener("pageshow",pageShow);
 function restore({explicit=false}={}){
  if(!foreground()){suspend();return Promise.resolve(view);}
  if(mutation)return Promise.resolve(view);
  if(flight&&flight.generation===generation)return flight.promise;
  if(["locked","session-changed","login-unconfirmed","logout-unconfirmed"].includes(view.status)&&explicit!==true)return Promise.resolve(view);
  const before=anchor;
  // Publish checking with no profile/proof before networking. Capture generation
  // before notifying; reentrant invalidation must not start a stale request.
  const expected=generation+1;
  const task=Promise.resolve().then(async()=>{
   if(generation!==expected)return view;
   try{
    return await coordinator.run("shared",async()=>{
    if(generation!==expected)return view;
    const result=await client.request("me");
    if(generation!==expected||result.generation!==expected)return view;
    if(!foreground()){suspend();return view;}
    if(result.status===401){advance("anonymous");return view;}
    if(!result.ok||result.status!==200){advance("unavailable");return view;}
    const next=validateProfileResponse(mode,result.data);
    if(before&&(!sameAuthority(before,next)||before.expiresAt!==next.expiresAt)&&explicit!==true){
     advance("session-changed");return view;
    }
    anchor=next;
    advance("authenticated",next);
    return view;
    });
   }catch{
    if(generation===expected)advance("unavailable");
    return view;
   }finally{
    if(flight?.generation===expected)flight=null;
   }
  });
  flight={generation:expected,promise:task};
  advance("checking");
  return task;
 }
 // The mutation marker survives local invalidation until the actual request
 // settles. Aborting fetch is not proof that Set-Cookie or a write was undone.
 // Advancing the generation aborts this controller's requests, but Web Locks
 // release only when their callbacks settle. Drain just these local callbacks
 // before the non-waiting exclusive request. Do not queue behind another tab,
 // retry a mutation, or keep protected UI visible during the drain.
 async function drainLocalBusiness(pending){
  if(!pending.length)return;
  let timer;
  try{await Promise.race([Promise.all(pending),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new CookieApiError("AUTH_OPERATION_BUSY")),5000);})]);}
  finally{clearTimeout(timer);}
 }
 function beginMutation(status,work,previous=null){
  if(!foreground()){suspend();fail("SESSION_REVALIDATION_REQUIRED");}
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  const expected=generation+1;
  const marker={},pending=[...localBusiness];
  mutation=marker;
  const task=Promise.resolve().then(async()=>{
   try{
    if(generation!==expected)fail("STALE_RESPONSE");
    await drainLocalBusiness(pending);
    if(generation!==expected||!foreground())fail("STALE_RESPONSE");
    return await coordinator.run("exclusive",async()=>{
     if(generation!==expected)fail("STALE_RESPONSE");
     return work(expected);
    });
   }catch(error){
    // Refuse concurrent/unsupported browser coordination; no network retry.
    if(generation===expected)advance("locked");
    throw error;
   }finally{
    if(mutation===marker)mutation=null;
   }
  });
  advance(status,null,previous);
  return task;
 }
 function inputText(value,max){
  return typeof value==="string"&&value.length>0&&new TextEncoder().encode(value).length<=max&&!value.includes(String.fromCharCode(0));
 }
 function resultSummary(result,extra={}){
  return Object.freeze({ok:result.ok,status:result.status,code:result.code,retryAfter:result.retryAfter,...extra});
 }
 async function signIn(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(!exactKeys(input,["email","password",...(mode==="tenant"?["organizationId"]:[])])||
    !inputText(input.email,1024)||!inputText(input.password,1024)||
    (mode==="tenant"&&!validId(input.organizationId)))fail("INVALID_LOGIN_INPUT");
  // Bootstrap or explicitly reconcile an uncertain cookie before a new login.
  // A locked/changed session must never be silently replaced.
  if(!["anonymous","authenticated"].includes(view.status))fail("SESSION_REVALIDATION_REQUIRED");
  const previous=proof;
  const json={email:input.email,password:input.password,...(mode==="tenant"?{organizationId:input.organizationId}:{})};
  return beginMutation("signing-in",async expected=>{
   try{
    const result=await client.request("login",{json});
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(!result.ok){
     // Never restore old UI on the strength of a failed login response.
     // 401 means bad credentials, not proof that a prior cookie is absent.
     const knownFailure=[400,401,429].includes(result.status);
     const status=knownFailure&&!previous?"anonymous":knownFailure?"locked":"login-unconfirmed";
     advance(status);
     return resultSummary(result,{confirmed:false});
    }
    if(result.status!==200)fail("AUTH_CONTRACT_MISMATCH");
    const issued=validateProfileResponse(mode,result.data);
    if(previous&&issued.sessionVersion===previous.sessionVersion)fail("AUTH_CONTRACT_MISMATCH");
    if(mode==="tenant"&&issued.profile.organizationId!==json.organizationId)fail("AUTH_CONTRACT_MISMATCH");
    // Cookie delivery cannot be inferred from the JSON alone.
    const check=await client.request("me");
    if(generation!==expected||check.generation!==expected)fail("STALE_RESPONSE");
    if(!check.ok||check.status!==200)fail("LOGIN_UNCONFIRMED");
    const confirmed=validateProfileResponse(mode,check.data);
    if(!sameAuthority(issued,confirmed)||issued.expiresAt!==confirmed.expiresAt)fail("LOGIN_UNCONFIRMED");
    anchor=confirmed;
    advance("authenticated",confirmed);
    if(!isCurrent(expected+1))fail("STALE_RESPONSE");
    return resultSummary(result,{confirmed:true,generation:expected+1});
   }catch(error){
    if(generation===expected)advance("login-unconfirmed");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail("LOGIN_UNCONFIRMED");
   }finally{json.password="";}
  },previous);
 }
 async function signInPrivileged(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="tenant")fail("PRIVILEGED_LOGIN_UNAVAILABLE");
  if(!exactKeys(input,["email","password","organizationId"])||!inputText(input.email,254)||
    !inputText(input.password,1024)||!validId(input.organizationId))fail("INVALID_LOGIN_INPUT");
  // Rotation is only from a confirmed privileged session of the same tenant.
  // The backend binds the exact cookie/version/CSRF and source authority.
  if(view.status!=="anonymous"&&!(view.status==="authenticated"&&proof&&proof.profile.role!=="Driver"&&proof.profile.organizationId===input.organizationId))fail("SESSION_REVALIDATION_REQUIRED");
  const previous=proof;
  const json={email:input.email,password:input.password,organizationId:input.organizationId};
  return beginMutation("signing-in",async expected=>{
   let attempt=null,completionSent=false;
   try{
    const started=await client.request("privilegedBegin",{json});json.password="";
    if(generation!==expected||started.generation!==expected)fail("STALE_RESPONSE");
    if(!started.ok){
     advance([400,401,429].includes(started.status)&&!previous?"anonymous":"locked");
     return resultSummary(started,{confirmed:false});
    }
    if(started.status!==200)fail("AUTH_CONTRACT_MISMATCH");
    attempt=validateAttempt(started.data);
    const assertion=await getAssertion(attempt.publicKey,abort.signal);
    if(generation!==expected)fail("STALE_RESPONSE");
    if(!record(assertion))fail("ASSERTION_UNAVAILABLE");
    completionSent=true;
    const result=await client.request("privilegedComplete",{json:{operationId:attempt.operationId,preauthCredential:attempt.preauthCredential,sourceBinding:attempt.sourceBinding,response:assertion}});
    attempt.preauthCredential="";attempt.sourceBinding="";
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(!result.ok){
     advance([400,401,429].includes(result.status)?(previous?"locked":"anonymous"):"login-unconfirmed");
     return resultSummary(result,{confirmed:false});
    }
    if(result.status!==200)fail("AUTH_CONTRACT_MISMATCH");
    const issued=validateProfileResponse(mode,result.data);
    if(issued.profile.role==="Driver"||issued.profile.organizationId!==json.organizationId)fail("AUTH_CONTRACT_MISMATCH");
    if(previous&&(issued.sessionVersion===previous.sessionVersion||issued.csrfToken===previous.csrfToken||
       ["role","organizationId","membershipId","employeeId"].some(k=>issued.profile[k]!==previous.profile[k])))fail("AUTH_CONTRACT_MISMATCH");
    const check=await client.request("me");
    if(generation!==expected||check.generation!==expected)fail("STALE_RESPONSE");
    if(!check.ok||check.status!==200)fail("LOGIN_UNCONFIRMED");
    const confirmed=validateProfileResponse(mode,check.data);
    if(!sameAuthority(issued,confirmed)||issued.expiresAt!==confirmed.expiresAt)fail("LOGIN_UNCONFIRMED");
    anchor=confirmed;advance("authenticated",confirmed);
    if(!isCurrent(expected+1))fail("STALE_RESPONSE");
    return resultSummary(result,{confirmed:true,generation:expected+1});
   }catch(error){
    if(generation===expected)advance(completionSent?"login-unconfirmed":previous?"locked":"anonymous");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail(completionSent?"LOGIN_UNCONFIRMED":"PRIVILEGED_ASSERTION_UNCONFIRMED");
   }finally{json.password="";if(attempt){attempt.preauthCredential="";attempt.sourceBinding="";}}
  },previous);
 }
 async function signOut(){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(view.status!=="authenticated"||!proof)fail("SESSION_REQUIRED");
  const previous=proof;
  return beginMutation("signing-out",async expected=>{
   try{
    const result=await client.request("logout");
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(!result.ok||result.status!==204)fail("LOGOUT_UNCONFIRMED");
    // HTTP success alone is insufficient to confirm cookie state. Never
    // silently adopt a newer cookie installed by another browser tab.
    const check=await client.request("me");
    if(generation!==expected||check.generation!==expected)fail("STALE_RESPONSE");
    if(check.status!==401)fail("LOGOUT_UNCONFIRMED");
    anchor=null;advance("anonymous");
    return resultSummary(result,{confirmed:true});
   }catch(error){
    if(generation===expected)advance("logout-unconfirmed");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail("LOGOUT_UNCONFIRMED");
   }
  },previous);
 }
 async function requestRecovery(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="tenant")fail("RECOVERY_UNAVAILABLE");
  if(view.status!=="anonymous")fail("SESSION_REVALIDATION_REQUIRED");
  if(!exactKeys(input,["email"])||!inputText(input.email,254))fail("INVALID_RECOVERY_INPUT");
  return beginMutation("recovering",async expected=>{
   try{
    const result=await client.request("recover",{json:{email:input.email}});
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(result.ok&&(result.status!==202||!exactKeys(result.data,["success","message"])||
      result.data.success!==true||typeof result.data.message!=="string"||result.data.message.length>256))fail("AUTH_CONTRACT_MISMATCH");
    if(!result.ok&&![400,429].includes(result.status))fail("RECOVERY_UNCONFIRMED");
    advance("anonymous");
    return resultSummary(result);
   }catch(error){
    if(generation===expected)advance("anonymous");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail("RECOVERY_UNCONFIRMED");
   }
  });
 }
 async function resetPassword(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="tenant")fail("RECOVERY_UNAVAILABLE");
  if(view.status!=="anonymous")fail("SESSION_REVALIDATION_REQUIRED");
  if(!exactKeys(input,["token","newPassword"])||typeof input.token!=="string"||!CSRF.test(input.token)||
    !inputText(input.newPassword,1024))fail("INVALID_RECOVERY_INPUT");
  const json={token:input.token,newPassword:input.newPassword};
  return beginMutation("resetting-password",async expected=>{
   try{
    const result=await client.request("consumeRecovery",{json});
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(!result.ok){
     if(![400,429].includes(result.status))fail("RECOVERY_UNCONFIRMED");
     advance("anonymous");return resultSummary(result,{confirmed:false});
    }
    if(result.status!==204)fail("AUTH_CONTRACT_MISMATCH");
    const check=await client.request("me");
    if(generation!==expected||check.generation!==expected)fail("STALE_RESPONSE");
    if(check.status!==401)fail("RECOVERY_UNCONFIRMED");
    anchor=null;advance("anonymous");return resultSummary(result,{confirmed:true});
   }catch(error){
    if(generation===expected)advance("locked");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail("RECOVERY_UNCONFIRMED");
   }finally{json.token="";json.newPassword="";}
  });
 }
 async function register(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="legacy")fail("REGISTRATION_UNAVAILABLE");
  if(view.status!=="anonymous")fail("SESSION_REVALIDATION_REQUIRED");
  if(!exactKeys(input,["firstname","lastname","employeeId","gender","email","password"])||
    !inputText(input.firstname,200)||!inputText(input.lastname,200)||!inputText(input.employeeId,128)||
    !inputText(input.email,254)||!["Male","Female"].includes(input.gender)||
    !inputText(input.password,1024))fail("INVALID_REGISTRATION_INPUT");
  // Password policy remains server-owned; no new client composition or
  // bcrypt limits here. A7 will establish the shared versioned policy.
  const json={firstname:input.firstname.trim(),lastname:input.lastname.trim(),employeeId:input.employeeId.trim(),gender:input.gender,email:input.email.trim(),password:input.password};
  if(!json.firstname||!json.lastname||!json.employeeId||!json.email)fail("INVALID_REGISTRATION_INPUT");
  return beginMutation("registering",async expected=>{
   try{
    const result=await client.request("register",{json});
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(result.ok){
     if(result.status!==201||!exactKeys(result.data,["success","message"])||result.data.success!==true||
        typeof result.data.message!=="string"||result.data.message.length>256)fail("AUTH_CONTRACT_MISMATCH");
     advance("anonymous");
     return resultSummary(result,{pendingApproval:true});
    }
    if(![400,409,429].includes(result.status))fail("REGISTRATION_UNCONFIRMED");
    advance("anonymous");
    return resultSummary(result,{pendingApproval:false});
   }catch(error){
    if(generation===expected)advance("locked");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail("REGISTRATION_UNCONFIRMED");
   }finally{json.password="";}
  });
 }

 // Invitation claims and verification do not establish a session. The tenant
 // and requested role are bound to the invitation on the server, never input.
 async function claimOnboarding(operation,json,check){
  const errorCode=operation==="registerInvited"?"REGISTRATION_UNCONFIRMED":"VERIFICATION_UNCONFIRMED";
  return beginMutation(operation==="registerInvited"?"registering":"verifying-email",async expected=>{
   try{
    const result=await client.request(operation,{json});
    if(generation!==expected||result.generation!==expected)fail("STALE_RESPONSE");
    if(!result.ok){
     if(![400,403,429].includes(result.status))fail(errorCode);
     advance("anonymous");return resultSummary(result,{pendingApproval:false});
    }
    const summary=check(result);
    const me=await client.request("me");
    if(generation!==expected||me.generation!==expected)fail("STALE_RESPONSE");
    if(me.status!==401)fail(errorCode);
    anchor=null;advance("anonymous");
    return resultSummary(result,summary);
   }catch(error){
    if(generation===expected)advance("locked");
    if(error instanceof CookieApiError&&error.code==="STALE_RESPONSE")throw error;
    fail(errorCode);
   }finally{json.secret="";if(Object.hasOwn(json,"password"))json.password="";}
  });
 }
 async function registerInvited(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="tenant")fail("REGISTRATION_UNAVAILABLE");
  if(view.status!=="anonymous")fail("SESSION_REVALIDATION_REQUIRED");
  if(!exactKeys(input,["invitationId","secret","firstname","lastname","password"])||
    typeof input.invitationId!=="string"||!UUID.test(input.invitationId)||typeof input.secret!=="string"||!CSRF.test(input.secret)||
    !inputText(input.firstname,200)||!inputText(input.lastname,200)||input.firstname!==input.firstname.trim()||input.lastname!==input.lastname.trim()||
    !inputText(input.password,72)||input.password.length<12)fail("INVALID_REGISTRATION_INPUT");
  const json={invitationId:input.invitationId,secret:input.secret,firstname:input.firstname,lastname:input.lastname,password:input.password};
  return claimOnboarding("registerInvited",json,result=>{
   const data=result.data,r=data?.registration;
   if(result.status!==201||!exactKeys(data,["success","registration"])||data.success!==true||
      !exactKeys(r,["ok","invitationId","organizationId","membershipId","status"])||r.ok!==true||r.invitationId!==json.invitationId||
      !validId(r.organizationId)||!validId(r.membershipId)||r.status!=="pending")fail("AUTH_CONTRACT_MISMATCH");
   return {pendingApproval:true,emailVerificationRequired:true};
  });
 }
 async function verifyEmail(input){
  if(mutation||flight)fail("AUTH_OPERATION_BUSY");
  if(mode!=="tenant")fail("VERIFICATION_UNAVAILABLE");
  if(view.status!=="anonymous")fail("SESSION_REVALIDATION_REQUIRED");
  if(!exactKeys(input,["challengeId","secret"])||typeof input.challengeId!=="string"||!UUID.test(input.challengeId)||
    typeof input.secret!=="string"||!CSRF.test(input.secret))fail("INVALID_VERIFICATION_INPUT");
  return claimOnboarding("verifyEmail",{challengeId:input.challengeId,secret:input.secret},result=>{
   const data=result.data,r=data?.verification;
   if(result.status!==200||!exactKeys(data,["success","verification"])||data.success!==true||
      !exactKeys(r,["ok","organizationId","membershipId","accountStatus","membershipStatus"])||r.ok!==true||
      !validId(r.organizationId)||!validId(r.membershipId)||r.accountStatus!=="approved"||r.membershipStatus!=="pending")fail("AUTH_CONTRACT_MISMATCH");
   return {pendingApproval:true,emailVerified:true};
  });
 }
 async function requestBusiness(options){
  if(!foreground()){suspend();fail("SESSION_REQUIRED");}
  if(view.status!=="authenticated")fail("SESSION_REQUIRED");
  const expected=generation;
  let settled;const local=new Promise(resolve=>{settled=resolve;});localBusiness.add(local);
  try{
   return await coordinator.run("shared",async()=>{
    if(!isCurrent(expected))fail("STALE_RESPONSE");
    const result=await client.request("business",options);
    if(!isCurrent(expected)||result.generation!==expected)fail("STALE_RESPONSE");
    if(result.sessionRejected){
     // Do not silently adopt another browser tab's cookie or retry a write.
     advance("session-changed");
     fail("SESSION_REVALIDATION_REQUIRED");
    }
    return result;
   });
  }catch(error){
   if(isCurrent(expected)&&error instanceof CookieApiError&&["AUTH_OPERATION_BUSY","SESSION_COORDINATION_UNAVAILABLE"].includes(error.code))advance("session-changed");
   throw error;
  }finally{localBusiness.delete(local);settled();}
 }
 function dispose(){
  if(disposed)return;
  disposed=true;
  lifecycleDocument?.removeEventListener("visibilitychange",visibilityChanged);
  lifecycleWindow?.removeEventListener("pagehide",pageHide);
  lifecycleWindow?.removeEventListener("pageshow",pageShow);
  coordinator.close();invalidate();listeners.clear();
 }
 return Object.freeze({getSnapshot,subscribe,isCurrent,restore,invalidate,dispose,signIn,signInPrivileged,signOut,requestRecovery,resetPassword,register,registerInvited,verifyEmail,requestBusiness});
}

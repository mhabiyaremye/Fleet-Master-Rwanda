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

/** Inactive, per-browser-app controller for server profile restoration and
 * protected requests. Public snapshots omit CSRF and transport proof. Nothing
 * is persisted. Login/logout and cookie mutation serialization are separate
 * gates; this controller never sends cookie-mutating authentication requests.
 * Consumers must check isCurrent immediately before applying business data. */
export function createCookieSessionController({mode,fetchImpl}={}){
 if(!["tenant","legacy"].includes(mode))fail("INVALID_CLIENT_CONFIGURATION");
 let generation=0,abort=new AbortController(),proof=null,anchor=null,flight=null;
 let view=Object.freeze({status:"initial",generation,profile:null,expiresAt:null,lastActivityAt:null,effectiveExpiryAt:null});
 const listeners=new Set();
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
 function advance(status,next=null){
  const old=abort;
  generation+=1;abort=new AbortController();proof=next;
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
 const isCurrent=value=>view.status==="authenticated"&&generation===value;
 function invalidate(){
  // Explicit local lock, not server logout. A later deliberate restoration
  // is necessary; a background focus check must not reopen protected UI.
  anchor=null;flight=null;advance("locked");
 }
 function restore({explicit=false}={}){
  if(flight&&flight.generation===generation)return flight.promise;
  if((view.status==="locked"||view.status==="session-changed")&&explicit!==true)return Promise.resolve(view);
  const before=anchor;
  // Publish checking with no profile/proof before networking. Capture generation
  // before notifying; reentrant invalidation must not start a stale request.
  const expected=generation+1;
  const task=Promise.resolve().then(async()=>{
   if(generation!==expected)return view;
   try{
    const result=await client.request("me");
    if(generation!==expected||result.generation!==expected)return view;
    if(result.status===401){advance("anonymous");return view;}
    if(!result.ok||result.status!==200){advance("unavailable");return view;}
    const next=validateProfileResponse(mode,result.data);
    if(before&&!sameAuthority(before,next)&&explicit!==true){
     advance("session-changed");return view;
    }
    anchor=next;
    advance("authenticated",next);
    return view;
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
 async function requestBusiness(options){
  if(view.status!=="authenticated")fail("SESSION_REQUIRED");
  const expected=generation;
  const result=await client.request("business",options);
  if(!isCurrent(expected)||result.generation!==expected)fail("STALE_RESPONSE");
  if(result.sessionRejected){
   // Do not silently adopt another browser tab's cookie or retry a write.
   advance("session-changed");
   fail("SESSION_REVALIDATION_REQUIRED");
  }
  return result;
 }
 return Object.freeze({getSnapshot,subscribe,isCurrent,restore,invalidate,requestBusiness});
}

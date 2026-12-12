import {employeeDetailsPath} from "./employee-reference.js";
import type {OperationalRole} from "../../../../shared/contracts/identity.js";
export type LifecycleAction="deactivate"|"reactivate";
type Status="approved"|"deactivated";
type Scope=Readonly<{organizationId:string;targetMembershipId:string;actorMembershipId:string;role:string}>;
export type LifecycleIntent=Readonly<Scope&{action:LifecycleAction;expectedVersion:string;operationId:string}>;
type Outcome=Readonly<{kind:"confirmed"}|{kind:"denied";message:string}|{kind:"unknown";message:string}>;
type Request=(path:string,options:RequestInit)=>Promise<Response>;
const unknown:Outcome=Object.freeze({kind:"unknown",message:"Lifecycle outcome unconfirmed. Do not submit again. Reconcile the recorded operation."});
function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
 return value!==null&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
}
function id(v:unknown):v is string{try{employeeDetailsPath(v);return true;}catch{return false;}}
function version(v:unknown):v is string{return typeof v==="string"&&/^(0|[1-9]\d{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;}
function uuid(v:unknown):v is string{return typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);}
function role(v:unknown):v is OperationalRole{return v==="Driver"||v==="Fleet Manager"||v==="Finance Manager";}
function timestamp(v:unknown):boolean{return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString().slice(0,19)===v.slice(0,19);}
function action(v:unknown):v is LifecycleAction{return v==="deactivate"||v==="reactivate";}
function scopeValid(s:Scope):boolean{return id(s.organizationId)&&id(s.targetMembershipId)&&id(s.actorMembershipId)&&s.actorMembershipId!==s.targetMembershipId&&role(s.role);}
export function lifecycleMarker(org:string,target:string):string{
 if(!id(org)||!id(target))throw Error("Invalid lifecycle identity.");
 return "fmr.lifecycle.unconfirmed:"+org+":"+target;
}
export function parseLifecycleIntent(raw:string,scope:Scope):LifecycleIntent{
 const v:unknown=JSON.parse(raw);
 if(!scopeValid(scope)||!exact(v,["organizationId","targetMembershipId","actorMembershipId","role","action","expectedVersion","operationId"])||
 v.organizationId!==scope.organizationId||v.targetMembershipId!==scope.targetMembershipId||v.actorMembershipId!==scope.actorMembershipId||v.role!==scope.role||
 !action(v.action)||!version(v.expectedVersion)||BigInt(v.expectedVersion)===9223372036854775807n||!uuid(v.operationId))throw Error("Lifecycle operation requires manual reconciliation.");
 return {...scope,action:v.action,expectedVersion:v.expectedVersion,operationId:v.operationId};
}
export function lifecycleIntent(scope:Scope,a:LifecycleAction,v:string,operationId:string):LifecycleIntent{
 return parseLifecycleIntent(JSON.stringify({...scope,action:a,expectedVersion:v,operationId}),scope);
}
export function lifecyclePath(target:string,operationId?:string):string{
 if(operationId!==undefined&&!uuid(operationId))throw Error("Invalid lifecycle operation.");
 return employeeDetailsPath(target)+"/lifecycle"+(operationId===undefined?"":"/operations/"+operationId);
}
export function parseLifecycleCurrent(value:unknown,org:string,target:string,status:Status):string{
 if(!id(org)||!id(target)||!exact(value,["ok","organizationId","targetMembershipId","version","status"])||value.ok!==true||
 value.organizationId!==org||value.targetMembershipId!==target||value.status!==status||!version(value.version)||BigInt(value.version)===9223372036854775807n)throw Error("Lifecycle record changed. Refresh before proceeding.");
 return value.version;
}
const codes:Readonly<Record<number,readonly string[]>>={400:["INVALID_MEMBERSHIP_LIFECYCLE"],401:["INVALID_TENANT_SESSION"],403:["MEMBERSHIP_ACCESS_DENIED"],404:["MEMBERSHIP_NOT_FOUND","NOT_FOUND"],409:["MEMBERSHIP_STATE_CONFLICT","MEMBERSHIP_CUSTODY_CONFLICT"]};
const messages:Readonly<Record<number,string>>={400:"Check the submitted information.",401:"Sign in again.",403:"This operation is not permitted.",404:"The record is unavailable.",409:"The record has changed. Refresh before proceeding."};
export async function lifecycleRequest(request:Request,token:string,intent:LifecycleIntent,reconcile=false):Promise<Outcome>{
 try{
  const i=parseLifecycleIntent(JSON.stringify(intent),intent);
  if(!token)return unknown;
  const response=await request("/api/tenant"+lifecyclePath(i.targetMembershipId,reconcile?i.operationId:undefined),{
   method:reconcile?"GET":"POST",headers:{Authorization:"Bearer "+token,...(reconcile?{}:{"Content-Type":"application/json"})},
   ...(reconcile?{}:{body:JSON.stringify({action:i.action,expectedVersion:i.expectedVersion,operationId:i.operationId})}),cache:"no-store",signal:AbortSignal.timeout(20000)});
  const result:unknown=await response.json();
  if(!response.ok){
   if(reconcile)return unknown; // absence or denial is not proof of rollback
   const message=messages[response.status];
   if(message&&exact(result,["success","code"])&&result.success===false&&typeof result.code==="string"&&codes[response.status]?.includes(result.code))
    return {kind:"denied",message:result.code==="MEMBERSHIP_CUSTODY_CONFLICT"?"Resolve outstanding vehicle custody and trips before deactivation.":message};
   return unknown;
  }
  if(response.status!==200||!exact(result,["success","lifecycle"])||result.success!==true||
   !exact(result.lifecycle,["ok","organizationId","targetMembershipId","actorMembershipId","operationId","version","action","previousStatus","nextStatus","role","revokedSessions","occurredAt"]))return unknown;
  const e=result.lifecycle;
  if(e.ok!==true||e.organizationId!==i.organizationId||e.targetMembershipId!==i.targetMembershipId||e.actorMembershipId!==i.actorMembershipId||
   e.operationId!==i.operationId||e.action!==i.action||e.role!==i.role||!version(e.version)||BigInt(e.version)!==BigInt(i.expectedVersion)+1n||
   !version(e.revokedSessions)||!timestamp(e.occurredAt)||
   (i.action==="deactivate"?e.previousStatus!=="approved"||e.nextStatus!=="deactivated":e.previousStatus!=="deactivated"||e.nextStatus!=="approved"||e.revokedSessions!=="0"))return unknown;
  return {kind:"confirmed"};
 }catch{return unknown;}
}

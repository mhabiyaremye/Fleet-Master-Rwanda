import type { MembershipDecisionInput, OperationalRole } from "../../../../shared/contracts/identity.js";
import {employeeDetailsPath} from "./employee-reference.js";

export const operationalRoles:readonly OperationalRole[]=Object.freeze(["Driver","Fleet Manager","Finance Manager"]);
export function decisionInput(action:unknown,role:unknown):MembershipDecisionInput{
 if(action==="reject"&&role===undefined)return {action:"reject"};
 if(action==="approve"&&operationalRoles.some(x=>x===role))return {action:"approve",role:role as OperationalRole};
 throw Error("Select a valid membership decision.");
}
export function decisionMarker(org:string,id:string):string{
 employeeDetailsPath(org);employeeDetailsPath(id);
 return "fmr.membership.unconfirmed:"+org+":"+id;
}
type Outcome=Readonly<{kind:"confirmed"}|{kind:"denied";message:string}|{kind:"unknown";message:string}>;
const unknown:Outcome=Object.freeze({kind:"unknown",message:"Decision outcome unconfirmed. Do not submit again. Refresh the record and contact an administrator to reconcile the audit."});
const denials:Readonly<Record<number,string>>={400:"Check the submitted information.",401:"Sign in again.",403:"This operation is not permitted.",404:"The record is unavailable.",409:"The record has changed. Refresh before deciding."};
function record(value:unknown):value is Record<string,unknown>{return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function exactRecord(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
 return record(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function canonicalId(value:unknown):value is string{
 try{employeeDetailsPath(value);return true;}catch{return false;}
}
function validRole(value:unknown):value is OperationalRole|null{
 return value===null||operationalRoles.some(role=>role===value);
}
function validTimestamp(value:unknown):boolean{
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value))return false;
 const parsed=Date.parse(value);
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,19)===value.slice(0,19);
}
export async function submitMembershipDecision(request:(path:string,options:RequestInit)=>Promise<Response>,token:string,org:string,id:string,actorId:string,input:MembershipDecisionInput):Promise<Outcome>{
 if(!token||!canonicalId(org)||!canonicalId(id)||!canonicalId(actorId)||actorId===id)return unknown;
 const path="/api/tenant"+employeeDetailsPath(id)+"/decision";
 const body=decisionInput(input.action,input.action==="approve"?input.role:undefined);
 try{
  const response=await request(path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(20000)});
  if(!response.ok){
   const message=denials[response.status],error:unknown=await response.json().catch(()=>null);
   const expected:Readonly<Record<number,readonly string[]>>={400:["INVALID_MEMBERSHIP_DECISION"],401:["INVALID_TENANT_SESSION"],403:["MEMBERSHIP_ACCESS_DENIED"],404:["MEMBERSHIP_NOT_FOUND","NOT_FOUND"],409:["MEMBERSHIP_STATE_CONFLICT"]};
   return message&&exactRecord(error,["success","code"])&&error.success===false&&typeof error.code==="string"&&expected[response.status]?.includes(error.code)?{kind:"denied",message}:unknown;
  }
  return confirmDecision(await response.json(),response.status,org,id,actorId,body);
 }catch{return unknown;}
}

function confirmDecision(result:unknown,status:number,org:string,id:string,actorId:string,body:MembershipDecisionInput):Outcome{
  if(status!==200||!exactRecord(result,["success","decision"])||result.success!==true||
     !exactRecord(result.decision,["ok","proposal","decidedAt"])||result.decision.ok!==true||
     !exactRecord(result.decision.proposal,["organizationId","actorMembershipId","targetMembershipId","action","expectedStatus","nextStatus","previousRole","nextRole"]))return unknown;
  const p=result.decision.proposal;
  if(!canonicalId(p.organizationId)||!canonicalId(p.actorMembershipId)||!canonicalId(p.targetMembershipId)||
     p.organizationId!==org||p.actorMembershipId!==actorId||p.targetMembershipId!==id||p.actorMembershipId===p.targetMembershipId||
     !validRole(p.previousRole)||!validRole(p.nextRole)||p.action!==body.action||p.expectedStatus!=="pending"||
    (body.action==="approve"?(p.nextStatus!=="approved"||p.nextRole!==body.role):(p.nextStatus!=="rejected"||p.nextRole!==p.previousRole)))return unknown;
  if(!validTimestamp(result.decision.decidedAt))return unknown;
  return {kind:"confirmed"};
}

type CookieDecisionResult=Readonly<{ok:boolean;status:number;code:string|null;data:unknown;generation:number}>;
export async function submitCookieMembershipDecision(request:(options:{path:string;method:string;json:MembershipDecisionInput;signal:AbortSignal})=>Promise<CookieDecisionResult>,isCurrent:(generation:number)=>boolean,org:string,id:string,actorId:string,input:MembershipDecisionInput):Promise<Outcome>{
 if(!canonicalId(org)||!canonicalId(id)||!canonicalId(actorId)||actorId===id)return unknown;
 const body=decisionInput(input.action,input.action==="approve"?input.role:undefined);
 try{
  const r=await request({path:"/api/tenant"+employeeDetailsPath(id)+"/decision",method:"POST",json:body,signal:AbortSignal.timeout(20000)});
  if(!isCurrent(r.generation))return unknown;
  if(!r.ok){
   const expected:Readonly<Record<number,readonly string[]>>={400:["INVALID_MEMBERSHIP_DECISION"],403:["MEMBERSHIP_ACCESS_DENIED"],404:["MEMBERSHIP_NOT_FOUND"],409:["MEMBERSHIP_STATE_CONFLICT"]};
   const message=denials[r.status];
   return message&&r.code!==null&&expected[r.status]?.includes(r.code)?{kind:"denied",message}:unknown;
  }
  return confirmDecision(r.data,r.status,org,id,actorId,body);
 }catch{return unknown;}
}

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
export async function submitMembershipDecision(request:(path:string,options:RequestInit)=>Promise<Response>,token:string,org:string,id:string,input:MembershipDecisionInput):Promise<Outcome>{
 const path="/api/tenant"+employeeDetailsPath(id)+"/decision";
 const body=decisionInput(input.action,input.action==="approve"?input.role:undefined);
 try{
  const response=await request(path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(20000)});
  if(!response.ok){
   const message=denials[response.status],error:unknown=await response.json().catch(()=>null);
   const expected:Readonly<Record<number,readonly string[]>>={400:["INVALID_MEMBERSHIP_DECISION"],401:["INVALID_TENANT_SESSION"],403:["MEMBERSHIP_ACCESS_DENIED"],404:["MEMBERSHIP_NOT_FOUND","NOT_FOUND"],409:["MEMBERSHIP_STATE_CONFLICT"]};
   return message&&record(error)&&error.success===false&&typeof error.code==="string"&&expected[response.status]?.includes(error.code)?{kind:"denied",message}:unknown;
  }
  const result:unknown=await response.json();
  if(!record(result)||result.success!==true||!record(result.decision)||result.decision.ok!==true||!record(result.decision.proposal))return unknown;
  const p=result.decision.proposal;
  if(p.organizationId!==org||p.targetMembershipId!==id||p.action!==body.action||p.expectedStatus!=="pending"||
    (body.action==="approve"?(p.nextStatus!=="approved"||p.nextRole!==body.role):(p.nextStatus!=="rejected"||p.nextRole!==p.previousRole)))return unknown;
  if(typeof result.decision.decidedAt!=="string"||!Number.isFinite(Date.parse(result.decision.decidedAt)))return unknown;
  return {kind:"confirmed"};
 }catch{return unknown;}
}

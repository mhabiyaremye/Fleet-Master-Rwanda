"use strict";
// Inert disposable fixture model only. No driver, action callback, SQL or
// operational authority. All event inputs represent synthetic test evidence.
const fields=["environment","organizationId","locatorId","endpointId","generation","poolId","operation","database","databaseOid","login","pid","backendStart","backendType","tag","serverAddress","serverPort","epoch"];
function snapshot(o){
 if(!o||typeof o!=="object")throw Error("invalid fixture identity");
 const out={};
 for(const k of fields){
  const d=Object.getOwnPropertyDescriptor(o,k);
  if(!d||!Object.hasOwn(d,"value")||!["string","number"].includes(typeof d.value))throw Error("invalid fixture identity");
  out[k]=d.value;
 }
 if(out.environment!=="test"||out.backendType!=="client backend"||!Number.isInteger(out.pid)||out.pid<=0||
 !/^[0-9]+\.[0-9]{6}$/.test(out.backendStart)||!/^[0-9]+\.[0-9]{6}$/.test(out.epoch))throw Error("invalid fixture identity");
 return Object.freeze(out);
}
function exact(a,b){
 if(a.backendStart!==b.backendStart)return false; // A2_PID_GUARD
 return fields.filter(k=>k!=="backendStart").every(k=>a[k]===b[k]);
}
function createBoundaryModel(expected,ownedConnection){
 const identity=snapshot(expected);
 if(!ownedConnection||typeof ownedConnection!=="object")throw Error("invalid fixture connection");
 let owner=null,fenced=false,settled=false,cancellationReceipt=false,spent=false;
 const isOwner=h=>owner!==null&&h===owner;
 return Object.freeze({
  claim(){
   if(owner!==null)return null; // A2_OWNER_GUARD
   owner=Object.freeze({});return owner;
  },
  fence(h){if(!isOwner(h)||spent)return false;fenced=true;return true;},
  settle(h){if(!isOwner(h)||!fenced||spent)return false;settled=true;return true;},
  // This records an imaginary event; it never invokes a cancellation.
  recordInertCancellation(h){if(!isOwner(h)||!fenced||spent)return false;cancellationReceipt=true;return true;},
  assess(h,{kind,connection,before,atBoundary}={}){
   if(!isOwner(h)||spent||!fenced)return "denied-owner-or-state";
   if(kind!=="self"&&kind!=="forced")return "denied-kind";
   let a,b;
   try{a=snapshot(before);b=snapshot(atBoundary);}catch{return "denied-identity";}
   if(!exact(identity,a)||!exact(identity,b))return "denied-identity";
   if(kind==="forced"&&!cancellationReceipt)return "denied-escalation-order"; // A2_ORDER_GUARD
   if(kind==="forced")return "quarantine-unproven-boundary"; // A2_RACE_GUARD
   if(!settled||connection!==ownedConnection)return "denied-settlement-or-connection";
   spent=true;
   // A model result only. No callback, target PID, close API or effect.
   return "inert-self-close-intent";
  }
 });
}
module.exports={createBoundaryModel};

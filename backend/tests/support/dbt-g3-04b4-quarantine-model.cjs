"use strict";
// Inert bounded ownership model; no SQL, replay, session or physical release authority.
const {operationKey}=require("./dbt-g3-04b3-reconciliation-model.cjs");
const attempts=new WeakMap(),proofs=new WeakMap();
function deny(){throw Error("DBT B4 quarantine denied");}
function opaque(){return Object.freeze({});}
function live(attempt){
 const a=attempts.get(attempt);
 if(!a||a.record.active!==attempt||a.record.state!=="quarantined")deny();
 return a;
}
// Trusted adapter boundary, not authentication. Admit at most one outcome SQL per attempt.
function authorize(attempt,ticket,action){
 const a=live(attempt);
 if(a.admitted)deny();
 if(a.record.ticket!==ticket)deny(); // B4_TICKET_GUARD
 if(action!=="lookup")deny(); // B4_LOOKUP_GUARD
 a.admitted=true;
}
// Only called by trusted fixture after successful B3 reconciliation return.
function attest(attempt,ticket,result){
 const a=live(attempt);
 if(!a.admitted||a.issued||a.record.ticket!==ticket)deny();
 if(!result||typeof result!=="object")deny();
 const status=Object.getOwnPropertyDescriptor(result,"status")?.value;
 const value=Object.getOwnPropertyDescriptor(result,"result")?.value;
 if(!(status==="unresolved"&&Reflect.ownKeys(result).length===1)&&
 !(status==="confirmed"&&Reflect.ownKeys(result).length===2&&typeof value==="string"&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n))deny();
 const evidence=opaque();
 proofs.set(evidence,Object.freeze({attempt,status}));a.issued=true;
 return evidence;
}
function createQuarantine(maxRecords=32,maxAttempts=16){
 if(!Number.isInteger(maxRecords)||maxRecords<1||maxRecords>32||!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>16)deny();
 const records=new Map(),handles=new WeakMap();
 function owned(handle){const r=handles.get(handle);if(!r||records.get(r.key)!==r)deny();return r;}
 function current(handle,attempt){const r=owned(handle);if(r.active!==attempt||live(attempt).record!==r)deny();return r;}
 function snapshot(r){return Object.freeze({state:r.state,attempts:r.count,inFlight:r.active!==null});}
 return Object.freeze({
  register(ticket){
   let key;try{key=operationKey(ticket);}catch{deny();}
   if(records.has(key))deny(); // B4_DUPLICATE_GUARD
   if(records.size>=maxRecords)deny();
   const handle=opaque(),r={key,ticket,state:"quarantined",count:0,active:null};
   records.set(key,r);handles.set(handle,r);return handle;
  },
  begin(handle){
   const r=owned(handle);
   if(r.state!=="quarantined"||r.active!==null||r.count>=maxAttempts)deny();
   const attempt=opaque();r.count++;r.active=attempt;
   attempts.set(attempt,{record:r,admitted:false,issued:false});return attempt;
  },
  complete(handle,attempt,evidence){
   const r=current(handle,attempt),p=proofs.get(evidence);if(!p)deny();
   if(p.attempt!==attempt)deny(); // B4_FRESHNESS_GUARD
   r.active=null;
   if(p.status==="unresolved")return snapshot(r); // B4_UNRESOLVED_GUARD
   r.state="resolved";return snapshot(r);
  },
  fail(handle,attempt){const r=current(handle,attempt);r.active=null;return snapshot(r);},
  snapshot(handle){return snapshot(owned(handle));},
  size(){return records.size;}
 });
}
module.exports={createQuarantine,authorize,attest};

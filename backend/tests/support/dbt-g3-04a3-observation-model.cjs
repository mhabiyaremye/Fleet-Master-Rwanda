"use strict";
// Test-only evidence model. No driver, action API, release API or operational authority.
const fields=["environment","organizationId","locatorId","endpointId","database","databaseOid","login","pid","backendStart","backendType","tag","serverAddress","serverPort","epoch"];
const stamp=v=>typeof v==="string"&&/^[0-9]{1,16}\.[0-9]{6}$/.test(v)?BigInt(v.replace(".","")):null;
function tuple(o){
 if(!o||typeof o!=="object")throw Error("invalid observation identity");
 const out={};
 for(const k of fields){
  const d=Object.getOwnPropertyDescriptor(o,k);
  if(!d||!Object.hasOwn(d,"value"))throw Error("invalid observation identity");
  out[k]=d.value;
  if(k==="pid"||k==="serverPort"){
   if(!Number.isInteger(out[k])||out[k]<1||out[k]>(k==="pid"?2147483647:65535))throw Error("invalid observation identity");
  }else if(typeof out[k]!=="string"||!out[k]||out[k].length>128)throw Error("invalid observation identity");
 }
 if(out.environment!=="test"||out.backendType!=="client backend"||stamp(out.backendStart)===null||stamp(out.epoch)===null)throw Error("invalid observation identity");
 return Object.freeze(out);
}
const exact=(a,b)=>fields.every(k=>a[k]===b[k]);
const sameScope=(a,b)=>fields.filter(k=>!["pid","backendStart","tag"].includes(k)).every(k=>a[k]===b[k]);
function createWindow({target,observer,baseline,start,budget,maxAttempts}){
 const t=tuple(target),m=tuple(observer);
 let watermark=stamp(baseline);
 if(!sameScope(t,m)||t.pid===m.pid||watermark===null||watermark<stamp(t.backendStart)||watermark<stamp(m.backendStart)||
 !Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(budget)||budget<1||budget>10000||
 !Number.isSafeInteger(start+budget)||!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>20)throw Error("invalid observation window");
 const deadline=start+budget;
 let last=start,attempts=0,pending=null,status="ready",terminal=false;
 function within(now){
  if(!Number.isSafeInteger(now)||now<last)return false;
  last=now;
  if(now>=deadline)return false; // A3_DEADLINE_GUARD
  return true;
 }
 function stop(reason){pending=null;terminal=true;status=reason;return status;}
 return Object.freeze({
  begin(now){
   if(terminal)return null;
   if(pending!==null){stop("unresolved-overlap");return null;}
   if(!within(now)){stop("unresolved-deadline");return null;}
   if(attempts>=maxAttempts){stop("unresolved-budget");return null;}
   attempts++;pending=Object.freeze({});return pending;
  },
  record(ticket,evidence,now){
   if(terminal)return status;
   if(!pending||ticket!==pending)return stop("unresolved-ticket");
   pending=null;
   if(!within(now))return stop("unresolved-deadline");
   let seen,observedAt;
   try{seen=tuple(evidence.observer);observedAt=stamp(evidence.observedAt);}catch{return stop("unresolved-evidence");}
   if(!exact(m,seen)||seen.pid===t.pid)return stop("unresolved-observer"); // A3_INDEPENDENCE_GUARD
   if(observedAt===null||observedAt<=watermark)return stop("unresolved-stale"); // A3_FRESHNESS_GUARD
   if(observedAt===null)return stop("unresolved-evidence");
   watermark=observedAt;
   if(evidence.target===null){status="unresolved-not-visible";return status;}
   let actual;try{actual=tuple(evidence.target);}catch{return stop("unresolved-evidence");}
   if(!exact(t,actual))return stop("unresolved-identity"); // A3_IDENTITY_GUARD
   status="observed-present";return status;
  },
  fail(ticket){if(terminal)return status;return stop(pending&&ticket===pending?"unresolved-read":"unresolved-ticket");},
  summary(){
   // No visibility result can establish closure or return capacity.
   let capacityRetained=false;
   if(status!=="confirmed-closure")capacityRetained=true; // A3_QUARANTINE_GUARD
   return Object.freeze({status,attempts,terminal,capacityRetained});
  }
 });
}
// Bounds caller waiting only; does not cancel, interrupt, or retry the read.
async function boundedRead(read,ms){
 if(!Number.isInteger(ms)||ms<1||ms>10000)throw Error("invalid read budget");
 let timer;
 try{return await Promise.race([Promise.resolve().then(read),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("observation read deadline")),ms);})]);}
 finally{clearTimeout(timer);}
}
module.exports={createWindow,boundedRead};

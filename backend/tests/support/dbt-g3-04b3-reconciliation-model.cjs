"use strict";
// Trusted fixture-only evidence. No SQL, production authority, retry or action API.
const {createHash}=require("node:crypto");
const tickets=new WeakMap();
const tenantFields=["environment","organizationId","locatorId","endpointId","credentialGeneration","secretReference"];
const actorFields=["membershipId","userId","membershipVersion","sessionVersion","role"];
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const decimal=x=>typeof x==="string"&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
function deny(){throw Error("DBT B3 reconciliation denied");}
function pick(o,keys){
 if(!o||typeof o!=="object"||Array.isArray(o))deny();
 const out={};for(const k of keys){const d=Object.getOwnPropertyDescriptor(o,k);if(!d||!Object.hasOwn(d,"value"))deny();out[k]=d.value;}
 return Object.freeze(out);
}
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
function binding(route,request){
 const r=pick(route,[...tenantFields,...actorFields]);
 const t=r.organizationId==="1"?["a","13"]:r.organizationId==="2"?["b","100"]:null;
 if(!t||r.environment!=="test"||r.locatorId!=="locator-"+t[0]||r.endpointId!=="endpoint-"+t[0]||
 r.credentialGeneration!==t[1]||r.secretReference!=="fixture-"+t[0]+"-"+t[1]||r.role!=="admin"||
 !decimal(r.membershipId)||!decimal(r.membershipVersion)||!uuid(r.sessionVersion)||!Number.isInteger(r.userId)||r.userId<1||r.userId>2147483647)deny();
 if(!request||typeof request!=="object"||Reflect.ownKeys(request).length!==2)deny();
 const q=pick(request,["operationId","delta"]);
 if(!uuid(q.operationId)||!Number.isInteger(q.delta)||q.delta<1||q.delta>10)deny();
 return Object.freeze({route:r,operationId:q.operationId,digest:createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",q.delta])).digest("hex")});
}
function issue(route,request,identity,trace){
 const b=binding(route,request);
 if(!identity||identity.status!=="identity-matched"||identity.action!=="lookup"||identity.organizationId!==b.route.organizationId||
 identity.generation!==b.route.credentialGeneration||identity.operationId!==b.operationId||identity.requestDigest!==b.digest||
 !uuid(identity.checkoutId)||!uuid(identity.leaseId)||!trace||trace.terminal!==true||trace.outcome!=="unknown"||
 !["commit-entered","driver-ack"].includes(trace.phase))deny();
 const ticket=Object.freeze({});
 tickets.set(ticket,b);return ticket;
}
function verify(ticket,route,action,request){
 const original=tickets.get(ticket);if(!original)deny();
 const b=binding(route,request);
 if(action!=="lookup")deny(); // B3_LOOKUP_GUARD
 if(!same(original.route,b.route,tenantFields))deny(); // B3_TENANT_GUARD
 if(!same(original.route,b.route,actorFields))deny(); // B3_ACTOR_GUARD
 if(original.operationId!==b.operationId||original.digest!==b.digest)deny(); // B3_REQUEST_GUARD
}
function interpret(result){
 if(!result||typeof result!=="object")deny();
 if(result.status==="not-observed"&&Reflect.ownKeys(result).length===1)return Object.freeze({status:"unresolved"}); // B3_UNRESOLVED_GUARD
 if(result.status==="committed"&&Reflect.ownKeys(result).length===2&&decimal(result.result))return Object.freeze({status:"confirmed",result:result.result});
 deny();
}
// Test-only stable tenant-operation key; deliberately excludes actor, payload and generation.
function operationKey(ticket){
 const b=tickets.get(ticket);if(!b)deny();
 return JSON.stringify([b.route.environment,b.route.organizationId,b.operationId]);
}
module.exports={issue,verify,interpret,operationKey};

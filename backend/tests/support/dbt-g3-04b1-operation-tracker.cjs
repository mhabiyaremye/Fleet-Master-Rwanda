"use strict";
// Test-only contract; no SQL, signal, release or operational authorization.
const {createHash}=require("node:crypto");
const {createTracker}=require("./dbt-g3-04a-session-tracker.cjs");
const routing=["environment","organizationId","locatorId","endpointId","credentialGeneration","secretReference"];
const actors=["membershipId","userId","membershipVersion","sessionVersion","role"];
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const decimal=x=>typeof x==="string"&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
function deny(){throw Error("DBT B1 operation identity denied");}
function pick(o,keys){
 if(!o||typeof o!=="object"||Array.isArray(o))deny();
 const out={};
 for(const k of keys){const d=Object.getOwnPropertyDescriptor(o,k);if(!d||!Object.hasOwn(d,"value"))deny();out[k]=d.value;}
 return Object.freeze(out);
}
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
function requestIdentity(action,request){
 if(!["apply","lookup"].includes(action)||!request||Reflect.ownKeys(request).length!==2)deny();
 const q=pick(request,["operationId","delta"]);
 if(!uuid(q.operationId)||!Number.isInteger(q.delta)||q.delta<1||q.delta>10)deny();
 return Object.freeze({operationId:q.operationId,action,digest:createHash("sha256").update(JSON.stringify(["dbt-b09-increment-v1",q.delta])).digest("hex")});
}
function routeIdentity(route){
 const r=pick(route,[...routing,...actors]);
 const expected=r.organizationId==="1"?["a","13","fmr_dbt_a_replacement"]:r.organizationId==="2"?["b","100","fmr_dbt_b"]:null;
 if(!expected||r.environment!=="test"||r.locatorId!=="locator-"+expected[0]||r.endpointId!=="endpoint-"+expected[0]||
 r.credentialGeneration!==expected[1]||r.secretReference!=="fixture-"+expected[0]+"-"+expected[1]||
 !decimal(r.membershipId)||!decimal(r.membershipVersion)||!Number.isInteger(r.userId)||r.userId<1||r.userId>2147483647||!uuid(r.sessionVersion)||r.role!=="admin")deny();
 return {route:r,database:"fmr_dbt_"+expected[0]+"_test",login:expected[2]};
}
function createOperationTracker(){
 const tracker=createTracker(),records=new Map();
 return Object.freeze({
  bind(checkout,route,action,request,observed){
   if(!checkout||typeof checkout!=="object"||records.has(checkout)||records.size>=32)deny();
   const c=pick(checkout,["poolId","checkoutId",...routing]);
   const {route:r,database,login}=routeIdentity(route),op=requestIdentity(action,request);
   if(!uuid(c.poolId)||!uuid(c.checkoutId)||!same(c,r,routing))deny();
   const scope=Object.freeze({environment:r.environment,organizationId:r.organizationId,locatorId:r.locatorId,endpointId:r.endpointId,
    generation:r.credentialGeneration,poolId:c.poolId,operation:op.operationId,database,login});
   const handle=tracker.register(scope,observed);
   records.set(checkout,Object.freeze({scope,handle,route:r,op,checkoutId:c.checkoutId}));
  },
  async verify(checkout,route,action,request,observed){
   const rec=records.get(checkout);if(!rec)deny();
   const {route:r}=routeIdentity(route),op=requestIdentity(action,request);
   if(!same(rec.route,r,routing))deny();
   if(!same(rec.route,r,actors))deny(); // B1_ACTOR_GUARD
   if(rec.op.operationId!==op.operationId)deny(); // B1_OPERATION_GUARD
   if(rec.op.action!==op.action||rec.op.digest!==op.digest)deny(); // B1_REQUEST_GUARD
   const checked=await tracker.validate(rec.handle,rec.scope,async()=>observed);
   if(records.get(checkout)!==rec)deny();
   return Object.freeze({status:"identity-matched",leaseId:checked.leaseId,checkoutId:rec.checkoutId,poolId:rec.scope.poolId,
    organizationId:r.organizationId,generation:r.credentialGeneration,operationId:rec.op.operationId,action:rec.op.action,
    requestDigest:rec.op.digest,database:rec.scope.database,login:rec.scope.login,pid:observed.pid,backendStart:observed.backendStart});
  },
  forget(checkout){const rec=records.get(checkout);if(!rec)deny();tracker.forget(rec.handle);records.delete(checkout);},
  size(){return records.size;}
 });
}
module.exports={createOperationTracker};

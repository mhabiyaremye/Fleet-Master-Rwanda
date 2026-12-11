"use strict";
// Offline identity contract. Only trusted fixture adapters may register or observe.
// No connection management, SQL, signaling, privileges, HTTP or operational authorization.
const {randomUUID}=require("node:crypto");
const scopeFields=["environment","organizationId","locatorId","endpointId","generation","poolId","operation","database","login"];
const physicalFields=["database","databaseOid","login","pid","backendStart","backendType","tag","serverAddress","serverPort","epoch"];
const identityFields=["environment","organizationId","locatorId","endpointId",...physicalFields];
function deny(){throw Error("DBT session identity denied");}
const opaque=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{1,64}$/.test(v);
const decimal=v=>typeof v==="string"&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const timestamp=v=>typeof v==="string"&&/^[0-9]{1,16}\.[0-9]{6}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
function copy(value,fields){
 if(!value||typeof value!=="object"||Array.isArray(value))deny();
 const out={};
 for(const k of fields){const d=Object.getOwnPropertyDescriptor(value,k);if(!d||!Object.hasOwn(d,"value"))deny();out[k]=d.value;}
 return Object.freeze(out);
}
function scope(value){
 const s=copy(value,scopeFields);
 if(s.environment!=="test"||!decimal(s.organizationId)||!opaque(s.locatorId)||!opaque(s.endpointId)||
 !decimal(s.generation)||!opaque(s.database)||!opaque(s.login)||!uuid(s.poolId)||!(s.operation==="no-business-operation"||uuid(s.operation)))deny();
 return s;
}
function tagFor(s){return "fmr:"+s.poolId+":"+s.generation;}
function identity(value){
 const o=copy(value,identityFields);
 if(o.environment!=="test"||!decimal(o.organizationId)||!opaque(o.locatorId)||!opaque(o.endpointId)||
 !opaque(o.database)||!decimal(o.databaseOid)||!opaque(o.login)||!Number.isInteger(o.pid)||o.pid<1||o.pid>2147483647||
 !timestamp(o.backendStart)||o.backendType!=="client backend"||typeof o.tag!=="string"||o.tag.length>63||
 typeof o.serverAddress!=="string"||o.serverAddress.length<1||o.serverAddress.length>64||
 !Number.isInteger(o.serverPort)||o.serverPort<1||o.serverPort>65535||!timestamp(o.epoch))deny();
 return o;
}
function sameScope(a,b){return scopeFields.every(k=>a[k]===b[k]);}
function sameIdentity(a,b){
 if(a.database!==b.database||a.databaseOid!==b.databaseOid)return false; // DBT_G3_04_DATABASE_GUARD
 if(a.backendStart!==b.backendStart)return false; // DBT_G3_04_BACKEND_START_GUARD
 return identityFields.filter(k=>!["database","databaseOid","backendStart"].includes(k)).every(k=>a[k]===b[k]);
}
function matchesScope(s,o){return ["environment","organizationId","locatorId","endpointId"].every(k=>s[k]===o[k])&&o.tag===tagFor(s);}
function physicalKey(o){return JSON.stringify([o.serverAddress,o.serverPort,o.epoch,o.pid]);}
function createTracker(max=32){
 if(!Number.isSafeInteger(max)||max<1||max>1024)deny();
 const records=new Map(),physical=new Set();
 return Object.freeze({
  register(binding,observed){
   const s=scope(binding),o=identity(observed),key=physicalKey(o);
   if(records.size>=max||physical.has(key)||!matchesScope(s,o)||s.database!==o.database||s.login!==o.login)deny();
   const handle=Object.freeze({});
   const record=Object.freeze({scope:s,identity:o,leaseId:randomUUID(),key});
   records.set(handle,record);physical.add(key);return handle;
  },
  async validate(handle,binding,observe){
   const record=records.get(handle),s=scope(binding);
   if(!record||!sameScope(record.scope,s)||typeof observe!=="function")deny();
   let fresh;
   try{fresh=identity(await observe(record.identity));}catch{deny();}
   if(records.get(handle)!==record||!matchesScope(s,fresh)||!sameIdentity(record.identity,fresh))deny();
   // Evidence only; not a permission, target list or claim of atomic identity.
   return Object.freeze({status:"identity-matched",leaseId:record.leaseId});
  },
  forget(handle){
   const r=records.get(handle);if(!r)deny();
   records.delete(handle);physical.delete(r.key);
  },
  size(){return records.size;}
 });
}
module.exports={createTracker,tagFor};

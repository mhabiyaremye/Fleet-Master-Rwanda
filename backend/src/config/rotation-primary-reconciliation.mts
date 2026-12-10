import {TenantRouteDenied} from "./tenant-routing.mts";

const fields=["organizationId","environment","operationId","workerId","fence","locatorId","endpointId","database","previousGeneration","nextGeneration","previousReference","nextReference","previousLogin","nextLogin","approvalReference","policyVersion","phase"] as const;
type Key=typeof fields[number];
export type CommittedRotationReceipt=Readonly<Record<Key,string>>;
type Binding=Readonly<Record<"organizationId"|"environment"|"locatorId"|"endpointId"|"generation"|"reference"|"status",string>>;
export interface PrimaryReconciliationAdapters {
 // Trusted authenticated fresh-primary transports, with bounded deadlines.
 // The witness receipt must be committed, independently read and immutable.
 readWitness(organizationId:string):Promise<unknown>;
 readPrimary(organizationId:string):Promise<unknown>;
 // Atomic exact-previous CAS plus durable receipt. No automatic retry.
 publishPrimary(receipt:CommittedRotationReceipt):Promise<boolean>;
}
function deny():never{throw new TenantRouteDenied();}
function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value))deny();
 const p:unknown=Object.getPrototypeOf(value);if(p!==Object.prototype&&p!==null)deny();
 return value as Record<string,unknown>;
}
function field(row:Record<string,unknown>,key:string):unknown{
 const d=Object.getOwnPropertyDescriptor(row,key);if(!d||!Object.hasOwn(d,"value"))deny();return d.value as unknown;
}
function exact(row:Record<string,unknown>,keys:readonly string[]):void{
 const own=Reflect.ownKeys(row);if(own.length!==keys.length||own.some(k=>typeof k!=="string"||!keys.includes(k)))deny();
}
function positive(s:string):boolean{return /^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n;}
function receipt(value:unknown):CommittedRotationReceipt{
 const row=record(value);exact(row,fields);
 const parsed={} as Record<Key,string>;
 for(const k of fields){const v=field(row,k);if(typeof v!=="string")deny();parsed[k]=v;}
 for(const k of ["organizationId","fence","previousGeneration","nextGeneration"] as const)if(!positive(parsed[k]))deny();
 for(const k of ["operationId","workerId"] as const)if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(parsed[k]))deny();
 for(const k of ["locatorId","endpointId","database","previousReference","nextReference","previousLogin","nextLogin","approvalReference","policyVersion"] as const)
  if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(parsed[k]))deny();
 if(!["test","staging","production"].includes(parsed.environment)||parsed.phase!=="witness_committed"||
  BigInt(parsed.nextGeneration)!==BigInt(parsed.previousGeneration)+1n||parsed.previousReference===parsed.nextReference||parsed.previousLogin===parsed.nextLogin)deny();
 return Object.freeze(parsed);
}
function sameReceipt(expected:CommittedRotationReceipt,actual:CommittedRotationReceipt):void{
 if(actual.fence!==expected.fence)deny();
 for(const k of fields)if(k!=="fence"&&actual[k]!==expected[k])deny();
}
function expectedBinding(r:CommittedRotationReceipt,next:boolean):Binding{
 return {organizationId:r.organizationId,environment:r.environment,locatorId:r.locatorId,endpointId:r.endpointId,
  generation:next?r.nextGeneration:r.previousGeneration,reference:next?r.nextReference:r.previousReference,status:"ready"};
}
function matches(value:unknown,b:Binding):boolean{
 const row=record(value),keys=Object.keys(b) as (keyof Binding)[];exact(row,keys);
 return keys.every(k=>field(row,k)===b[k]);
}
function state(value:unknown,r:CommittedRotationReceipt):"previous"|"committed"{
 const row=record(value);exact(row,["binding","receipt"]);const b=field(row,"binding"),e=field(row,"receipt");
 if(matches(b,expectedBinding(r,false))&&e===null)return "previous";
 if(!matches(b,expectedBinding(r,true)))deny();
 sameReceipt(r,receipt(e));return "committed";
}
/** Reconcile only an independently retained immutable committed intent.
 * Caller expectation is not authority. An uncertain write is observed once,
 * never blindly replayed. No cross-store atomicity or external fencing claim.
 */
export async function reconcilePrimary(environment:"test"|"staging"|"production",expected:unknown,adapters:PrimaryReconciliationAdapters):Promise<"committed">{
 try{
  const wanted=receipt(expected);if(wanted.environment!==environment)deny();
  const readWitness=async()=>{const actual=receipt(await adapters.readWitness(wanted.organizationId));sameReceipt(wanted,actual);return actual;};
  const actual=await readWitness();
  if(state(await adapters.readPrimary(actual.organizationId),actual)==="previous"){
   // A fresh independent receipt is required immediately before writing.
   sameReceipt(actual,await readWitness());
   try{await adapters.publishPrimary(actual);}catch{/* uncertain outcome: independent readback only */}
  }
  if(state(await adapters.readPrimary(actual.organizationId),actual)!=="committed")deny();
  sameReceipt(actual,await readWitness());
  return "committed";
 }catch{deny();}
}

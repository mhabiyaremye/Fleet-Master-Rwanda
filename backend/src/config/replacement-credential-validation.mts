import {TenantRouteDenied} from "./tenant-routing.mts";

/** Prepublication evidence contract. Trusted provisioning code supplies the
 * intended binding and independently authenticated same-client observation.
 * This does not fetch secrets, authenticate, publish, or authorize a request.
 */
function deny():never{throw new TenantRouteDenied();}
function record(value:unknown):Record<string,unknown>{
 if(value===null||typeof value!=="object"||Array.isArray(value))deny();
 const p:unknown=Object.getPrototypeOf(value);
 if(p!==Object.prototype&&p!==null)deny();
 return value as Record<string,unknown>;
}
function field(row:Record<string,unknown>,key:string):unknown{
 const d=Object.getOwnPropertyDescriptor(row,key);
 if(!d||!Object.hasOwn(d,"value"))deny();
 return d.value as unknown;
}
function positive(value:unknown):value is string{
 return typeof value==="string"&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
}
function opaque(value:unknown):value is string{
 return typeof value==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
export function assertReplacementObservation(current:unknown,intended:unknown,resolved:unknown,observed:unknown):void{
 try{
  const old=record(current),next=record(intended),secret=record(resolved),actual=record(observed);
  for(const key of ["environment","organizationId","locatorId","endpointId","database"] as const){
   const value=field(next,key);
   if(key==="environment"? !["test","staging","production"].includes(String(value))||typeof value!=="string":key==="organizationId"?!positive(value):!opaque(value))deny();
   if(field(old,key)!==value||field(secret,key)!==value||field(actual,key)!==value)deny();
  }
  const before=field(old,"credentialGeneration"),after=field(next,"credentialGeneration");
  if(!positive(before)||!positive(after)||BigInt(after)!==BigInt(before)+1n)deny();
  const priorRef=field(old,"secretReference"),ref=field(next,"secretReference");
  if(!opaque(priorRef)||!opaque(ref)||priorRef===ref)deny();
  if(field(secret,"credentialGeneration")!==after||field(secret,"secretReference")!==ref)deny();
  const priorLogin=field(old,"login"),login=field(next,"login");
  if(!opaque(priorLogin)||!opaque(login)||priorLogin===login||field(secret,"login")!==login)deny();
  if(field(actual,"login")!==login||field(actual,"sessionLogin")!==login)deny();
  for(const key of ["runtimeRestricted","schemaCompatible","authorityImmutable","privilegesEquivalent","probePassed"] as const)
   if(field(actual,key)!==true)deny();
 }catch{deny();}
}

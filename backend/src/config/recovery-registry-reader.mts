import {createPostgresRegistryReader} from "./postgres-registry-reader.mts";
import type {RegistryQuery,RegistryBinding} from "./postgres-registry-reader.mts";
import {TenantRouteDenied} from "./tenant-routing.mts";
import type {Environment} from "./tenant-routing.mts";

/** The witness must have an independent persistence/restore boundary.
 * Both transports must satisfy the fresh-primary reader contract.
 * Read registry first, witness last; exact matching at observation is not
 * distributed atomicity or protection against rollback of both stores.
 */
export function createRecoveryRegistryReader(env:Environment,registryQuery:RegistryQuery,witnessQuery:RegistryQuery,maxPending:number,deadlineMs:number){
 if(registryQuery===witnessQuery)throw new TenantRouteDenied();
 const registry=createPostgresRegistryReader(env,registryQuery,maxPending,deadlineMs);
 const witness=createPostgresRegistryReader(env,witnessQuery,maxPending,deadlineMs);
 async function readRegistry(org:string,signal?:AbortSignal):Promise<Readonly<RegistryBinding>>{
  try{
   const current=await registry.readRegistry(org,signal);
   const retained=await witness.readRegistry(org,signal);
   if(signal?.aborted)throw new TenantRouteDenied();
   for(const key of ["organizationId","environment","locatorId","endpointId","credentialGeneration","secretReference","status"] as const){
    if(current[key]!==retained[key])throw new TenantRouteDenied();
   }
   return current;
  }catch{throw new TenantRouteDenied();}
 }
 return Object.freeze({readRegistry,snapshot:()=>Object.freeze({registryPending:registry.snapshot().pending,witnessPending:witness.snapshot().pending})});
}

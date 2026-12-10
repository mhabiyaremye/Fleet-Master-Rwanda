import { TenantRouteDenied } from "./tenant-routing.mts";
import type { Environment } from "./tenant-routing.mts";

/** Trusted transport must issue a fresh autocommit statement on the configured
 * control-plane primary, using the dedicated reader login, and settle only
 * after releasing/destroying its client. No cache, replica or fallback.
 * The fixed SQL targets the proposed DBT control-plane schema; not HTTP wired.
 */
export type RegistryQuery = (sql: string, values: readonly string[], signal: AbortSignal) => Promise<unknown>;
export interface RegistryBinding {
 readonly organizationId:string; readonly environment:Environment;
 readonly locatorId:string; readonly endpointId:string;
 readonly credentialGeneration:string; readonly secretReference:string;
 readonly status:"ready";
}
const statement = `SELECT organization_id::text AS "organizationId", environment,
 locator_id AS "locatorId", endpoint_id AS "endpointId",
 credential_generation::text AS "credentialGeneration",
 secret_reference AS "secretReference", status
 FROM dbt_registry.tenant_registry
 WHERE organization_id=$1::bigint AND environment=$2
 AND NOT pg_catalog.pg_is_in_recovery()`;
function deny():never { throw new TenantRouteDenied(); }
function positive(value:unknown):value is string {
 return typeof value==="string" && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value)<=9223372036854775807n;
}
function opaque(value:unknown):value is string {
 return typeof value==="string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
function field(row:object,key:string):unknown {
 const d=Object.getOwnPropertyDescriptor(row,key);
 if(!d||!Object.hasOwn(d,"value"))deny();
 return d.value as unknown;
}
function decode(rows:unknown,org:string,env:Environment):Readonly<RegistryBinding> {
 if(!Array.isArray(rows)||rows.length!==1)deny();
 const row=field(rows,"0");
 if(row===null||typeof row!=="object"||Array.isArray(row))deny();
 const proto:unknown=Object.getPrototypeOf(row);
 if(proto!==Object.prototype&&proto!==null)deny();
 const locatorId=field(row,"locatorId"),endpointId=field(row,"endpointId"),
  credentialGeneration=field(row,"credentialGeneration"),secretReference=field(row,"secretReference");
 if(field(row,"organizationId")!==org||field(row,"environment")!==env||field(row,"status")!=="ready"||
  !opaque(locatorId)||!opaque(endpointId)||!positive(credentialGeneration)||!opaque(secretReference))deny();
 return Object.freeze({organizationId:org,environment:env,status:"ready",locatorId,endpointId,credentialGeneration,secretReference});
}
export function createPostgresRegistryReader(env:Environment,query:RegistryQuery,maxPending:number,deadlineMs:number) {
 if(!["test","staging","production"].includes(env)||typeof query!=="function"||
  !Number.isSafeInteger(maxPending)||maxPending<1||maxPending>1000||
  !Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>60000)deny();
 let pending=0;
 async function readRegistry(org:string,caller?:AbortSignal):Promise<Readonly<RegistryBinding>> {
  if(!positive(org)||caller?.aborted||pending>=maxPending)deny();
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let cancel:()=>void=()=>{};
  pending++;
  try {
   const stop=new Promise<never>((_,reject)=>{
    cancel=()=>{controller.abort();reject(new TenantRouteDenied());};
    timer=setTimeout(cancel,deadlineMs);
    caller?.addEventListener("abort",cancel,{once:true});
    if(caller?.aborted)cancel();
   });
   const operation=Promise.resolve().then(()=>{
    if(controller.signal.aborted)deny();
    return query(statement,[org,env],controller.signal);
   }).finally(()=>{pending--;});
   const rows=await Promise.race([operation,stop]);
   if(controller.signal.aborted||caller?.aborted)deny();
   return decode(rows,org,env);
  } catch { return deny(); }
  finally {
   if(timer!==undefined)clearTimeout(timer);
   caller?.removeEventListener("abort",cancel);
  }
 }
 return Object.freeze({readRegistry,snapshot:()=>Object.freeze({pending})});
}

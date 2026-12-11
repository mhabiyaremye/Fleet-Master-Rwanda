import { randomUUID } from "node:crypto";
import { assertSecretBinding, TenantRouteDenied } from "./tenant-routing.mts";
import type { TenantRoute } from "./tenant-routing.mts";

/** G3-04A: observation-only, process-local disposable fixture contract.
 * No action adapter, database access, signaling, production or HTTP integration.
 * All pool/client objects and observations come from trusted server-side code.
 */
type Binding = Readonly<{
  organizationId:string; locatorId:string; endpointId:string; generation:string;
  database:string; login:string; epoch:string; poolId:string; applicationName:string;
}>;
type Physical = Readonly<{
  pid:number; backendStart:string; database:string; login:string;
  epoch:string; applicationName:string; backendType:"client backend";
}>;
type Lease = Readonly<{pool:object;client:object;binding:Binding;physical:Physical;leaseId:string}>;
function deny():never{throw new TenantRouteDenied();}
function object(v:unknown):object{
  if(v===null||typeof v!=="object")deny();
  return v;
}
function fields(v:unknown,keys:readonly string[]):Record<string,unknown>{
  const o=object(v),p:unknown=Object.getPrototypeOf(o);
  if(p!==Object.prototype&&p!==null)deny();
  if(Reflect.ownKeys(o).length!==keys.length)deny();
  const row:Record<string,unknown>=Object.create(null) as Record<string,unknown>;
  for(const k of keys){
    const d=Object.getOwnPropertyDescriptor(o,k);
    if(!d||!Object.hasOwn(d,"value"))deny();
    row[k]=d.value as unknown;
  }
  return row;
}
function name(v:unknown):string{
  if(typeof v!=="string"||!/^[a-z][a-z0-9_]{0,62}$/.test(v))deny();
  return v;
}
function positive(v:unknown):string{
  if(typeof v!=="string"||!/^[1-9][0-9]{0,18}$/.test(v)||BigInt(v)>9223372036854775807n)deny();
  return v;
}
function physical(v:unknown):Physical{
  const r=fields(v,["pid","backendStart","database","login","epoch","applicationName","backendType"]);
  if(typeof r.pid!=="number"||!Number.isSafeInteger(r.pid)||r.pid<1||r.pid>2147483647||
     r.backendType!=="client backend"||typeof r.applicationName!=="string"||
     !/^fmr:[0-9a-f]{32}:g[1-9][0-9]{0,18}$/.test(r.applicationName))deny();
  const start=positive(r.backendStart),epoch=positive(r.epoch);
  if(BigInt(start)<BigInt(epoch))deny();
  return Object.freeze({pid:r.pid,backendStart:start,database:name(r.database),login:name(r.login),
    epoch,applicationName:r.applicationName,backendType:r.backendType});
}
function bound(b:Binding,p:Physical):void{
  if(p.database!==b.database||p.login!==b.login||p.epoch!==b.epoch||p.applicationName!==b.applicationName)deny();
}
function samePhysical(a:Physical,b:Physical):void{
  if(a.database!==b.database)deny(); // G3-04A database identity guard
  if(a.backendStart!==b.backendStart)deny(); // G3-04A backend start guard
  if(a.pid!==b.pid||a.login!==b.login||a.epoch!==b.epoch||
    a.applicationName!==b.applicationName||a.backendType!==b.backendType)deny();
}
export class DisposableSessionIdentity {
  private readonly plans=new Map<object,Binding>();
  private readonly secretBindings=new WeakMap<Binding,string>();
  private readonly pools=new Map<object,Binding>();
  private readonly seenPools=new WeakSet<object>();
  private readonly active=new Map<object,Lease>();
  private readonly clients=new WeakSet<object>();
  private readonly limit:number;
  constructor(environment:unknown,maxTracked:number){
    if(environment!=="test"||!Number.isSafeInteger(maxTracked)||maxTracked<1||maxTracked>1000)deny();
    this.limit=maxTracked;
  }
  plan(route:TenantRoute,expected:unknown):Binding{
    try{
      assertSecretBinding(route,route);
      if(route.environment!=="test"||this.plans.size+this.pools.size>=this.limit)deny();
      const r=fields(expected,["database","login","epoch"]);
      const poolId=randomUUID().replaceAll("-","");
      const generation=positive(route.credentialGeneration);
      const b=Object.freeze({organizationId:route.organizationId,locatorId:route.locatorId,
        endpointId:route.endpointId,generation,database:name(r.database),login:name(r.login),
        epoch:positive(r.epoch),poolId,applicationName:"fmr:"+poolId+":g"+generation});
      this.secretBindings.set(b,route.secretReference);
      this.plans.set(b,b);return b;
    }catch{deny();}
  }
  // Abandon an unused plan without attaching an actual pool.
  discard(plan:unknown):void{
    if(!this.plans.delete(object(plan)))deny();
  }
  attach(plan:unknown,pool:unknown):void{
    const key=object(plan),p=object(pool),binding=this.plans.get(key);
    if(!binding||this.seenPools.has(p))deny();
    this.plans.delete(key);this.seenPools.add(p);this.pools.set(p,binding);
  }
  register(pool:unknown,client:unknown,route:TenantRoute,observed:unknown,marker:unknown):object{
    try{
      const p=object(pool),c=object(client),b=this.pools.get(p);
      assertSecretBinding(route,route);
      if(!b||route.environment!=="test"||this.active.size>=this.limit||this.clients.has(c)||
        route.organizationId!==b.organizationId||route.locatorId!==b.locatorId||
        route.endpointId!==b.endpointId||route.credentialGeneration!==b.generation||
        route.secretReference!==this.secretBindings.get(b))deny();
      const m=fields(marker,["environment","organizationId","locatorId","endpointId","organizationStatus","schemaVersion"]);
      if(m.environment!=="test"||m.organizationId!==b.organizationId||m.locatorId!==b.locatorId||
        m.endpointId!==b.endpointId||m.organizationStatus!=="active"||m.schemaVersion!==1)deny();
      const actual=physical(observed);bound(b,actual);
      // Conservative across logical endpoints: same epoch/PID cannot be tracked twice.
      for(const x of this.active.values()){
        if(x.physical.epoch===actual.epoch&&x.physical.pid===actual.pid)deny();
      }
      const handle=Object.freeze({});
      this.active.set(handle,Object.freeze({pool:p,client:c,binding:b,physical:actual,leaseId:randomUUID()}));
      this.clients.add(c);return handle;
    }catch{deny();}
  }
  /** Fresh observation comparison only; never an action authorization.
   * The caller must supply a genuinely fresh independently obtained row.
   */
  validate(handle:unknown,pool:unknown,client:unknown,observed:unknown):void{
    try{
      const lease=this.active.get(object(handle));
      if(!lease||lease.pool!==pool||lease.client!==client||this.pools.get(lease.pool)!==lease.binding)deny();
      samePhysical(lease.physical,physical(observed));
    }catch{deny();}
  }
  release(handle:unknown,pool:unknown,client:unknown):void{
    const key=object(handle),lease=this.active.get(key);
    if(!lease||lease.pool!==pool||lease.client!==client)deny();
    this.active.delete(key);this.clients.delete(lease.client);
  }
  // Removes ownership tracking only, not a pool close or backend disappearance claim.
  detach(pool:unknown):void{
    const p=object(pool);
    if(!this.pools.has(p))deny();
    for(const lease of this.active.values())if(lease.pool===p)deny();
    this.pools.delete(p);
  }
  snapshot(){return Object.freeze({plans:this.plans.size,pools:this.pools.size,activeLeases:this.active.size});}
}

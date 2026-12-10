import { resolveTenantRoute, assertSecretBinding, assertTenantObservation, TenantRouteDenied } from "./tenant-routing.mts";
import type { Environment, TenantRoute } from "./tenant-routing.mts";
import type { ManagedPool, TenantPoolManager } from "./tenant-pool-manager.mts";
import { performance } from "node:perf_hooks";

/** Synthetic Administrator-first transaction contract; no SQL or HTTP adapter. */
export type ProbeOperation = "admin-read-probe" | "admin-write-probe";
export type DurableRequest=Readonly<{operationId:string;delta:number}>;
export type DurableResult=Readonly<{status:"committed";result:string}>|Readonly<{status:"not-observed"}>;
type DurableAction="apply"|"lookup";
export interface TransactionAdapters<P extends ManagedPool,C extends object> {
  // Fixed durable operation adapter, no caller-provided SQL. Lookup performs
  // no business mutation; local authorization still takes membership locks.
  runDurable?(client:C,route:TenantRoute,action:DurableAction,request:DurableRequest,signal:AbortSignal):Promise<unknown>;
  // Current authority and registry, no cache or fallback; cooperate with signal.
  readAuthority(proof:string,org:string,signal:AbortSignal):Promise<unknown>;
  readRegistry(org:string,signal:AbortSignal):Promise<unknown>;
  // Checkout exactly one client; clean any partial checkout on rejection.
  checkout(pool:P,signal:AbortSignal):Promise<C>;
  // Begin on this client; enforce read-only for read probe, bounded statements.
  begin(client:C,operation:ProbeOperation,signal:AbortSignal):Promise<void>;
  // Read provisioner marker, restricted runtime privileges, schema and lock
  // authoritative local org/membership; retain locks until transaction ends.
  observe(client:C,route:TenantRoute,signal:AbortSignal):Promise<unknown>;
  // Set transaction-local scope on the SAME client.
  bindScope(client:C,route:TenantRoute,signal:AbortSignal):Promise<void>;
  // Fixed synthetic operation; no caller-provided SQL, callback, pool or client.
  runProbe(client:C,operation:ProbeOperation,signal:AbortSignal):Promise<void>;
  commit(client:C,signal:AbortSignal):Promise<unknown>;
  // Cleanup uses an independent bounded driver policy, not the aborted signal.
  rollback(client:C):Promise<unknown>;
  release(client:C,destroy:boolean):Promise<void>;
}
export class TenantCommitUnknown extends Error {
  readonly code="TENANT_COMMIT_UNKNOWN";
  constructor(){super("Transaction outcome unknown; reconcile before retrying");this.name="TenantCommitUnknown";}
}
type GrantData={route:TenantRoute;operation:ProbeOperation;expires:number;durable?:Readonly<{action:DurableAction;request:DurableRequest}>};
type Outcome="none"|"unknown"|"committed";
function deny():never{throw new TenantRouteDenied();}
function active(signal:AbortSignal):void{if(signal.aborted)deny();}
function operation(value:unknown):ProbeOperation{
  if(value==="admin-read-probe"||value==="admin-write-probe")return value;
  return deny();
}
function sameRoute(a:TenantRoute,b:TenantRoute):void{
  assertSecretBinding(a,b);
  for(const key of ["membershipId","userId","sessionVersion","membershipVersion","role"] as const)
    if(a[key]!==b[key])deny();
}
function own(value:unknown,key:string):unknown{
  if(!value||typeof value!=="object")return deny();
  const d=Object.getOwnPropertyDescriptor(value,key);
  if(!d||!Object.hasOwn(d,"value"))return deny();
  return d.value as unknown;
}
function durableRequest(value:unknown):DurableRequest{
  if(!value||typeof value!=="object"||Array.isArray(value))deny();
  const proto:unknown=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null)deny();
  const keys=Reflect.ownKeys(value);
  if(keys.length!==2||!keys.includes("operationId")||!keys.includes("delta"))deny();
  const id=own(value,"operationId"),delta=own(value,"delta");
  if(typeof id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)||
    typeof delta!=="number"||!Number.isInteger(delta)||delta<1||delta>10)deny();
  return Object.freeze({operationId:id,delta});
}
function durableResult(value:unknown,action:DurableAction):DurableResult{
  if(value===null&&action==="lookup")return Object.freeze({status:"not-observed"});
  if(typeof value!=="string"||!/^[1-9][0-9]{0,18}$/.test(value)||BigInt(value)>9223372036854775807n)deny();
  return Object.freeze({status:"committed",result:value});
}
function observation(route:TenantRoute,value:unknown,scoped:boolean):void{
  assertTenantObservation(route,value);
  if(own(value,"runtimeRestricted")!==true||own(value,"schemaCompatible")!==true||
    own(value,"scopeOrganizationId")!==(scoped?route.organizationId:null)||
    own(value,"scopeMembershipId")!==(scoped?route.membershipId:null))deny();
}

/**
 * Only trusted server code can instantiate this runner. Grants are opaque,
 * single-use, instance-bound, short-lived and contain no raw session proof.
 * Deadlines signal cancellation and deny further work; never race cleanup
 * against a timer and release a potentially live client.
 */
export class TenantTransactionRunner<P extends ManagedPool,C extends object>{
  private readonly grants=new WeakMap<object,GrantData>();
  private readonly env:Environment;
  private readonly pools:TenantPoolManager<P>;
  private readonly adapters:TransactionAdapters<P,C>;
  private readonly ttlMs:number;
  private readonly deadlineMs:number;
  private readonly clock:()=>number;
  constructor(env:Environment,pools:TenantPoolManager<P>,adapters:TransactionAdapters<P,C>,
    ttlMs:number,deadlineMs:number,clock:()=>number=()=>performance.now()){
    if(!["test","staging","production"].includes(env)||
      !Number.isSafeInteger(ttlMs)||ttlMs<1||ttlMs>60000||
      !Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>60000)deny();
    this.env=env;this.pools=pools;this.adapters=adapters;
    this.ttlMs=ttlMs;this.deadlineMs=deadlineMs;this.clock=clock;
  }
  private async current(proof:unknown,org:unknown,signal:AbortSignal):Promise<TenantRoute>{
    active(signal);
    const route=await resolveTenantRoute(this.env,proof,org,{
      readAuthority:(p,o)=>{active(signal);return this.adapters.readAuthority(p,o,signal);},
      readRegistry:o=>{active(signal);return this.adapters.readRegistry(o,signal);}
    });
    active(signal);
    if(route.role!=="admin")deny();
    return route;
  }
  async prepare(proof:unknown,org:unknown,requested:unknown,callerSignal?:AbortSignal):Promise<object>{
    const controller=new AbortController();
    const signal=callerSignal?AbortSignal.any([controller.signal,callerSignal]):controller.signal;
    const timer=setTimeout(()=>controller.abort(),this.deadlineMs);
    try{
      const op=operation(requested);
      const route=await this.current(proof,org,signal);
      const grant=Object.freeze({});
      this.grants.set(grant,{route,operation:op,expires:this.clock()+this.ttlMs});
      return grant;
    }catch{throw new TenantRouteDenied();}
    finally{clearTimeout(timer);}
  }
  async prepareDurable(proof:unknown,org:unknown,action:unknown,requested:unknown,callerSignal?:AbortSignal):Promise<object>{
    const controller=new AbortController();
    const signal=callerSignal?AbortSignal.any([controller.signal,callerSignal]):controller.signal;
    const timer=setTimeout(()=>controller.abort(),this.deadlineMs);
    try{
      if((action!=="apply"&&action!=="lookup")||!this.adapters.runDurable)deny();
      const request=durableRequest(requested);
      const route=await this.current(proof,org,signal);
      const grant=Object.freeze({});
      this.grants.set(grant,{route,operation:"admin-write-probe",expires:this.clock()+this.ttlMs,durable:Object.freeze({action,request})});
      return grant;
    }catch{throw new TenantRouteDenied();}
    finally{clearTimeout(timer);}
  }
  async execute(grant:unknown,proof:unknown,callerSignal?:AbortSignal):Promise<"committed">{
    const value=await this.executeInternal(grant,proof,false,callerSignal);
    if(value!=="committed")deny();
    return value;
  }
  async executeDurable(grant:unknown,proof:unknown,callerSignal?:AbortSignal):Promise<DurableResult>{
    const value=await this.executeInternal(grant,proof,true,callerSignal);
    if(value==="committed")deny();
    return value;
  }
  private async executeInternal(grant:unknown,proof:unknown,durable:boolean,callerSignal?:AbortSignal):Promise<"committed"|DurableResult>{
    if(!grant||typeof grant!=="object")return deny();
    const data=this.grants.get(grant);
    this.grants.delete(grant); // consume before any await, even on failure
    if(!data||this.clock()>=data.expires||Boolean(data.durable)!==durable)return deny();
    const {route,operation:op}=data;
    const controller=new AbortController();
    const requestSignal=callerSignal?AbortSignal.any([controller.signal,callerSignal]):controller.signal;
    const timer=setTimeout(()=>controller.abort(),this.deadlineMs);
    // Object keeps outcome visible outside manager's generic error boundary.
    const state:{outcome:Outcome;result?:"committed"|DurableResult}={outcome:"none"};
    try{
      const recheck=async(signal:AbortSignal)=>{sameRoute(route,await this.current(proof,route.organizationId,signal));active(signal);};
      await recheck(requestSignal);
      await this.pools.withPool(route,async (pool,leaseSignal)=>{
        const signal=AbortSignal.any([requestSignal,leaseSignal]);
        let client:C|undefined;
        let began=false;
        let destroy=true;
        try{
          active(signal);
          client=await this.adapters.checkout(pool,signal);
          active(signal);
          await this.adapters.begin(client,op,signal);
          began=true;
          active(signal);
          observation(route,await this.adapters.observe(client,route,signal),false);
          active(signal);
          await this.adapters.bindScope(client,route,signal);
          active(signal);
          observation(route,await this.adapters.observe(client,route,signal),true);
          await recheck(signal);
          if(data.durable){
            if(!this.adapters.runDurable)deny();
            state.result=durableResult(await this.adapters.runDurable(client,route,data.durable.action,data.durable.request,signal),data.durable.action);
          }else{
            await this.adapters.runProbe(client,op,signal);
            state.result="committed";
          }
          active(signal);
          observation(route,await this.adapters.observe(client,route,signal),true);
          await recheck(signal); // last successful global check is admission boundary
          active(signal);
          state.outcome="unknown";
          const result=await this.adapters.commit(client,signal);
          if(result!=="COMMIT")deny();
          state.outcome="committed";
          destroy=signal.aborted; // confirmed commit survives cancellation, but do not reuse cancelled client
        }finally{
          if(client){
            if(began&&state.outcome==="none"){
              try{await this.adapters.rollback(client);}catch{/* destroy regardless */}
            }
            try{await this.adapters.release(client,destroy);}
            catch{
              // Cannot establish safe release: stop all new pool admissions.
              // A confirmed commit remains confirmed; do not invite a retry.
              this.pools.stop();
              if(state.outcome!=="committed")deny();
            }
          }
        }
      });
      if(state.outcome!=="committed")return deny();
      if(!state.result)return deny();
      return state.result;
    }catch{
      if(state.outcome==="unknown")throw new TenantCommitUnknown();
      if(state.outcome==="committed"&&state.result)return state.result;
      throw new TenantRouteDenied();
    }finally{clearTimeout(timer);}
  }
}

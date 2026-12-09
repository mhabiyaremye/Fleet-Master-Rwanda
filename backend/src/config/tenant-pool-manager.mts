import { assertRegistryBinding, assertSecretBinding, TenantRouteDenied } from "./tenant-routing.mts";
import type { Environment, TenantRoute } from "./tenant-routing.mts";
import { performance } from "node:perf_hooks";

/**
 * Offline pool lifecycle. Only trusted server-side adapters/work may call it.
 * The factory must enforce maxConnections, return a fresh exclusively owned
 * pool, and clean up any partial creation if it rejects. A lease is not
 * authorization; do not return/retain a pool or start detached work.
 */
export interface ManagedPool { end(): Promise<void>; }
export interface PoolAdapters<P extends ManagedPool> {
  // Authoritative, current registry only; no cache fallback. Cooperate with cancellation.
  readRegistry(organizationId: string, signal: AbortSignal): Promise<unknown>;
  resolveSecret(route: TenantRoute, signal: AbortSignal): Promise<unknown>;
  createPool(secret: unknown, maxConnections: number, signal: AbortSignal): Promise<P>;
  // Optional synchronous, sanitized operational notification; never receives a pool or route.
  onDrainTimeout?(): void;
}
export interface PoolLimits {
  maxPools: number;
  maxPoolsPerTenant: number;
  maxTrackedTenants: number;
  maxLeases: number;
  maxLeasesPerTenant: number;
  connectionsPerPool: number;
  idleMs: number;
  creationMs: number;
  registryMs: number;
  closeMs: number;
  drainMs: number;
}
type State = "creating" | "ready" | "draining" | "closing" | "quarantined";
type Fence = { generation: bigint; locatorId: string; key: string };
type Entry<P> = {
  key: string; org: string; state: State; creating: boolean;
  leases: number; idleSince: number; controller: AbortController;
  ready: Promise<void>; pool: P | undefined;
  leaseController: AbortController;
  drainTimer: ReturnType<typeof setTimeout> | undefined;
  drainExpired: boolean;
};
function deny(): never { throw new TenantRouteDenied(); }
function validLimit(value: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= max;
}
function routeKey(r: TenantRoute): string {
  return JSON.stringify([r.environment,r.organizationId,r.locatorId,r.endpointId,
    r.credentialGeneration,r.secretReference]);
}

export class TenantPoolManager<P extends ManagedPool> {
  private readonly limits: Readonly<PoolLimits>;
  private readonly env: Environment;
  private readonly adapters: PoolAdapters<P>;
  private readonly clock: () => number;
  private readonly entries = new Set<Entry<P>>();
  private readonly fences = new Map<string,Fence>();
  private readonly seenPools = new WeakSet<object>();
  private readonly registryReads = new Map<string,number>();
  private pendingRegistryReads = 0;
  private stopped = false;
  private drainTimeouts = 0;

  constructor(env: Environment, limits: PoolLimits, adapters: PoolAdapters<P>,
    clock: () => number = () => performance.now()) {
    if (!["test","staging","production"].includes(env)) deny();
    const l = {...limits};
    for (const n of [l.maxPools,l.maxPoolsPerTenant,l.maxTrackedTenants,l.maxLeases,
      l.maxLeasesPerTenant,l.connectionsPerPool]) if (!validLimit(n,100000)) deny();
    for (const n of [l.idleMs,l.creationMs,l.closeMs,l.drainMs]) if (!validLimit(n,2147483647)) deny();
    if (!validLimit(l.registryMs,60000) || typeof adapters.readRegistry!=="function") deny();
    if (l.maxPoolsPerTenant > l.maxPools || l.maxLeasesPerTenant > l.maxLeases ||
        l.maxLeases > l.maxPools*l.connectionsPerPool ||
        l.maxLeasesPerTenant > l.maxPoolsPerTenant*l.connectionsPerPool) deny();
    this.limits=Object.freeze(l); this.env=env; this.adapters=adapters; this.clock=clock;
  }

  /** Counters only; no tenant IDs, endpoint data or secret references. */
  snapshot() {
    const states={creating:0,ready:0,draining:0,closing:0,quarantined:0};
    let leases=0;
    for(const e of this.entries){states[e.state]++;leases+=e.leases;}
    return Object.freeze({...states,pools:this.entries.size,leases,
      trackedTenants:this.fences.size,stopped:this.stopped,drainTimeouts:this.drainTimeouts,
      pendingRegistryReads:this.pendingRegistryReads});
  }

  /** Explicit maintenance tick; schedule externally only after integration. */
  sweepIdle(): void {
    const now=this.clock();
    for(const e of this.entries) if(e.state==="ready" && e.leases===0 &&
      now-e.idleSince>=this.limits.idleMs) this.drain(e);
  }

  /** Stop admission; give active work a bounded grace period, then signal cancellation. */
  stop(): void {
    this.stopped=true;
    for(const e of this.entries) this.drain(e);
  }

  async withPool<T>(route: TenantRoute, work: (pool:P,signal:AbortSignal)=>Promise<T>): Promise<T> {
    let entry: Entry<P> | undefined;
    let reserved=false;
    try {
      if(this.stopped || typeof work!=="function") deny();
      // Also establishes provenance (WeakSet of genuinely issued descriptors).
      assertSecretBinding(route,route);
      if(route.environment!==this.env) deny();
      await this.validateRegistry(route);
      if(this.stopped) deny();
      const org=route.organizationId,key=routeKey(route),generation=BigInt(route.credentialGeneration);
      const fence=this.fences.get(org);
      if(fence) {
        if(route.locatorId!==fence.locatorId || generation<fence.generation ||
          (generation===fence.generation && key!==fence.key)) deny();
      } else if(this.fences.size>=this.limits.maxTrackedTenants) deny();
      if(!fence || generation>fence.generation) {
        // Retain high-water marks even after eviction. Rotation is monotonic.
        this.fences.set(org,{generation,locatorId:route.locatorId,key});
        for(const e of this.entries) if(e.org===org && e.key!==key) this.drain(e);
      }
      this.sweepIdle();
      let total=0,tenantTotal=0,tenantPools=0;
      for(const e of this.entries){
        total+=e.leases;
        if(e.org===org){tenantTotal+=e.leases;tenantPools++;}
        if(e.key===key) {
          if(e.state!=="creating" && e.state!=="ready") deny();
          entry=e;
        }
      }
      if(total>=this.limits.maxLeases || tenantTotal>=this.limits.maxLeasesPerTenant) deny();
      if(!entry) {
        if(this.entries.size>=this.limits.maxPools || tenantPools>=this.limits.maxPoolsPerTenant) deny();
        entry=this.start(route,key);
      }
      if(entry.leases>=this.limits.connectionsPerPool) deny();
      entry.leases++; reserved=true;
      await entry.ready;
      if(this.stopped || entry.state!=="ready" || !entry.pool || this.fences.get(org)?.key!==key) deny();
      await this.validateRegistry(route);
      if(this.stopped || entry.state!=="ready" || !entry.pool ||
        this.fences.get(org)?.key!==key) deny();
      return await work(entry.pool,entry.leaseController.signal);
    } catch { throw new TenantRouteDenied(); }
    finally {
      if(entry && reserved) {
        entry.leases--;
        if(entry.leases===0) entry.idleSince=this.clock();
        this.maybeClose(entry);
      }
    }
  }

  private async validateRegistry(route: TenantRoute): Promise<void> {
    if(this.stopped) deny();
    const org=route.organizationId;
    const count=this.registryReads.get(org)??0;
    if(this.pendingRegistryReads>=this.limits.maxLeases || count>=this.limits.maxLeasesPerTenant) deny();
    this.registryReads.set(org,count+1);
    this.pendingRegistryReads++;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new TenantRouteDenied());},this.limits.registryMs);
    });
    // Keep read capacity charged until the actual adapter settles, even after timeout.
    const lookup=Promise.resolve().then(()=>this.adapters.readRegistry(org,controller.signal)).finally(()=>{
      this.pendingRegistryReads--;
      const remaining=(this.registryReads.get(org)??1)-1;
      if(remaining===0)this.registryReads.delete(org);else this.registryReads.set(org,remaining);
    });
    try{
      const observed=await Promise.race([lookup,deadline]);
      if(controller.signal.aborted || this.stopped) deny();
      assertRegistryBinding(route,observed);
    }finally{clearTimeout(timer);}
  }

  private start(route: TenantRoute,key: string): Entry<P> {
    const controller=new AbortController();
    const e:Entry<P>={key,org:route.organizationId,state:"creating",creating:true,
      leases:0,idleSince:this.clock(),controller,ready:Promise.resolve(),pool:undefined,
      leaseController:new AbortController(),drainTimer:undefined,drainExpired:false};
    this.entries.add(e); // reserve capacity before asynchronous creation
    e.ready=new Promise<void>((resolve,reject)=>{
      const abort=()=>{clearTimeout(timer);reject(new TenantRouteDenied());};
      const timer=setTimeout(()=>this.drain(e),this.limits.creationMs);
      controller.signal.addEventListener("abort",abort,{once:true});
      // Creation owns its capacity until actual settlement, even if caller timed out.
      void Promise.resolve().then(async()=>{
        if(controller.signal.aborted) deny();
        const secret=await this.adapters.resolveSecret(route,controller.signal);
        if(controller.signal.aborted) deny();
        assertSecretBinding(route,secret);
        const pool=await this.adapters.createPool(secret,this.limits.connectionsPerPool,controller.signal);
        if(!pool || typeof pool!=="object" || typeof pool.end!=="function" || this.seenPools.has(pool)) deny();
        this.seenPools.add(pool);
        e.pool=pool; // late result still has to be closed, never handed out
        if(controller.signal.aborted || e.state!=="creating") deny();
        e.state="ready";
        resolve();
      }).catch(()=>{this.drain(e);reject(new TenantRouteDenied());}).finally(()=>{
        clearTimeout(timer);
        controller.signal.removeEventListener("abort",abort);
        e.creating=false;
        this.maybeClose(e);
      });
    });
    return e;
  }

  private drain(e: Entry<P>): void {
    if(e.state==="creating" || e.state==="ready"){
      e.state="draining";
      e.controller.abort();
      e.drainTimer=setTimeout(()=>{
        if(e.state!=="draining")return;
        e.drainTimer=undefined;
        e.drainExpired=true;
        e.state="quarantined";
        this.drainTimeouts++;
        e.leaseController.abort();
        try{this.adapters.onDrainTimeout?.();}catch{/* notification must not obstruct cleanup */}
        this.maybeClose(e);
      },this.limits.drainMs);
    }
    this.maybeClose(e);
  }

  private maybeClose(e: Entry<P>): void {
    if((e.state!=="draining" && !(e.state==="quarantined" && e.drainExpired)) || e.creating || e.leases!==0) return;
    clearTimeout(e.drainTimer);
    e.drainTimer=undefined;
    e.drainExpired=false;
    const pool=e.pool;
    if(!pool){this.entries.delete(e);return;}
    e.state="closing";
    // Do not free capacity on a failed or unconfirmed close. Late success
    // can release it; rejection quarantines it until process recovery.
    const timer=setTimeout(()=>{e.state="quarantined";},this.limits.closeMs);
    void Promise.resolve().then(()=>pool.end()).then(()=>{
      clearTimeout(timer);
      this.entries.delete(e);
      e.pool=undefined;
    },()=>{
      clearTimeout(timer);
      e.state="quarantined";
    });
  }
}

import {createHmac,randomUUID} from "node:crypto";
import {isIP} from "node:net";
import {z} from "zod";
type Result={rows:unknown[];rowCount?:number|null;command?:string};
type Client={query:(sql:string,args?:unknown[])=>Promise<Result>;release:(destroy?:boolean)=>void};
type Pool={connect:()=>Promise<Client>};
type Denial={status:429;retryAfter:number}|{status:503};
type ChargeResult=Denial|{status:200};
export type Admission=Denial|{status:200;release:()=>Promise<void>;chargeAccount?:(email:unknown)=>Promise<ChargeResult>};
const WINDOW=300000,MAX_COOLDOWN=60000,MAX_KEYS=2048,MAX_ACTIVE=4,MAX_PENDING=4;
const policies={account:5,ip:20} as const;
const digestSchema=z.string().regex(/^[0-9a-f]{64}$/);
const guardSchema=z.strictObject({key_fingerprint:digestSchema.nullable()});
const identitySchema=z.strictObject({email:z.string().min(1),ip:z.string().min(1)});
const assertionIdentitySchema=z.strictObject({email:z.literal(""),ip:z.string().min(1)});
const roleSchema=z.strictObject({db:z.literal("fleet_master_assignment_test"),effective:z.literal("fleet_master_auth_admission"),login:z.literal("fleet_master_auth_admission"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false),password_read:z.literal(false),session_read:z.literal(false),schema_create:z.literal(false),database_create:z.literal(false)});
const bucketSchema=z.strictObject({kind:z.enum(["account","ip"]),digest:digestSchema,attempts:z.number().int().min(1).max(1000),expires_at:z.date(),blocked_until:z.date()});
const countSchema=z.strictObject({n:z.number().int().nonnegative()});
const unavailable=():Denial=>({status:503});
const throttled=(ms:number):Denial=>({status:429,retryAfter:Math.max(1,Math.min(300,Math.ceil(ms/1000)))});
const hash=(key:Buffer,domain:string,value:string)=>createHmac("sha256",key).update(domain).update("\0").update(value).digest("hex");
function one<T>(schema:z.ZodType<T>,r:Result):T{if(r.rows.length!==1)throw Error("Invalid admission cardinality");return schema.parse(r.rows[0]);}
function emailInput(value:unknown):value is string{
 if(typeof value!=="string"||Buffer.byteLength(value,"utf8")>1024)return false;
 const e=value.replace(/^ +| +$/g,"");
 return Buffer.byteLength(e,"utf8")<=254&&!/\s/.test(e)&&/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(e);
}
// Direct socket mode only. No trust in req.ip, Forwarded or X-Forwarded-For.
// A proxy deployment must supply a separately reviewed ingress policy.
export function canonicalSourceIp(value:unknown):string|null{
 if(typeof value!=="string"||value.length>64||value.includes("%")||!isIP(value))return null;
 if(isIP(value)===4)return value;
 const canonical=new URL("http://["+value+"]/").hostname.slice(1,-1);
 const mapped=/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
 if(mapped){
  const hi=parseInt(mapped[1]!,16),lo=parseInt(mapped[2]!,16);
  return [hi>>8,hi&255,lo>>8,lo&255].join(".");
 }
 return canonical;
}
export function trustedDirectSourceIp(req:{socket?:{remoteAddress?:unknown}}):string|null{
 return canonicalSourceIp(req?.socket?.remoteAddress);
}
async function transaction<T>(pool:Pool,work:(client:Client)=>Promise<T>):Promise<T>{
 const c=await pool.connect();let begun=false,destroy=false;
 try{
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='2000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  one(roleSchema,await c.query(`SELECT current_database() AS db,current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited,
   has_column_privilege(current_user,'public.users','password','SELECT') AS password_read,
   has_any_column_privilege(current_user,'public.user_sessions','SELECT') AS session_read,
   has_schema_privilege(current_user,'public','CREATE') AS schema_create,
   has_database_privilege(current_user,current_database(),'CREATE') AS database_create
   FROM pg_roles WHERE rolname=current_user`));
  const value=await work(c);
  const committed=await c.query("COMMIT");
  if(committed.command!=="COMMIT")throw Error("Admission commit unconfirmed");
  begun=false;return value;
 }catch(e){destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}throw e;}
 finally{c.release(destroy);}
}
function enabled(env:NodeJS.ProcessEnv){
 return env.CI==="true"&&env.RUN_ADM06A_INTEGRATION==="1"&&env.NODE_ENV!=="production"&&!env.DATABASE_URL&&env.db_host==="127.0.0.1"&&(env.DB_HOST??env.db_host)==="127.0.0.1"&&env.db_name==="fleet_master_assignment_test"&&env.DB_NAME==="fleet_master_assignment_test"&&env.db_user==="fleet_master_ci"&&env.db_password==="ci_only_app_password"&&/^\d+$/.test(env.db_port??"")&&(!env.DB_PORT||env.DB_PORT===env.db_port)&&(!env.DB_SSL_MODE||env.DB_SSL_MODE==="disable");
}
export const admissionIntegrationAllowed=enabled;
/** Inactive candidate. All replicas must share this database and one secret.
 * Lease rows are intentionally not expired/reclaimed automatically: a worker
 * may still be doing crypto after a network failure or pause. Fail closed.
 * No credential work starts before confirmed commit; no retry on uncertainty.
 */
export function createAdmission({pool,key}:{pool:Pool;key:Buffer}){
 if(!enabled(process.env)||!pool||!Buffer.isBuffer(key)||key.length!==32)throw Error("Isolated admission configuration required");
 const secret=Buffer.from(key),fingerprint=hash(secret,"key-version","adm06a-v1");let pending=0;
 async function lock(c:Client){
  const g=one(guardSchema,await c.query("SELECT key_fingerprint FROM fmr_auth_admission.guard WHERE singleton=true FOR UPDATE"));
  if(g.key_fingerprint===null){
   if((await c.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=$1 WHERE singleton=true AND key_fingerprint IS NULL",[fingerprint])).rowCount!==1)throw Error("Admission key initialization failed");
  }else if(g.key_fingerprint!==fingerprint)throw Error("Admission key mismatch");
 }
 return async function acquire(input:{operation:unknown;email:unknown;sourceIp:unknown}):Promise<Admission>{
  const assertion=input?.operation==="assertion"&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2C2_INTEGRATION==="1";
  if(!enabled(process.env)||!input||(!assertion&&(!(["login","register","recover","reset"].includes(String(input.operation))||(process.env.RUN_ADM06D1_INTEGRATION==="1"&&input.operation==="stepup"))||typeof input.operation!=="string"||!emailInput(input.email)))||(assertion&&input.email!==undefined))return unavailable();
  const ip=canonicalSourceIp(input.sourceIp);if(!ip||pending>=MAX_PENDING)return unavailable();
  const email=assertion?"":input.email;pending++;
  try{
   const leaseId=randomUUID();
   const result=await transaction(pool,async c=>{
    await lock(c);
    const {now}=one(z.strictObject({now:z.date()}),await c.query("SELECT clock_timestamp() AS now"));
    const instant=now.getTime();
    const canonical=one(assertion?assertionIdentitySchema:identitySchema,await c.query("SELECT lower(btrim($1::text)) AS email,CASE WHEN family($2::inet)=4 THEN host($2::inet) ELSE network(set_masklen($2::inet,64))::text END AS ip",[email,ip]));
    const keys=[hash(secret,"account",canonical.email),hash(secret,"ip",canonical.ip)];
    // Expired state is removed under the same global lock; bounded by MAX_KEYS.
    await c.query("DELETE FROM fmr_auth_admission.buckets WHERE expires_at<=$1",[now]);
    const buckets=z.array(bucketSchema).parse((await c.query("SELECT kind,digest,attempts,expires_at,blocked_until FROM fmr_auth_admission.buckets WHERE (kind='account' AND digest=$1 AND NOT $3::boolean) OR (kind='ip' AND digest=$2)",[...keys,assertion])).rows);
    const blocked=Math.max(0,...buckets.map(b=>b.blocked_until.getTime()-instant));
    if(blocked>0)return throttled(blocked);
    const active=one(countSchema,await c.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).n;
    if(active>=MAX_ACTIVE)return unavailable();
    const total=one(countSchema,await c.query("SELECT count(*)::int AS n FROM fmr_auth_admission.buckets")).n;
    if(total+(assertion?1:2)-buckets.length>MAX_KEYS)return unavailable();
    for(const [i,kind] of (["account","ip"] as const).entries()){
     if(assertion&&kind==="account")continue;
     const old=buckets.find(b=>b.kind===kind),attempts=(old?.attempts??0)+1;
     const expires=old?.expires_at??new Date(instant+WINDOW);
     const delay=attempts<policies[kind]?0:Math.min(MAX_COOLDOWN,2000*2**Math.min(5,attempts-policies[kind]));
     const until=new Date(Math.min(expires.getTime(),instant+delay));
     const saved=await c.query("INSERT INTO fmr_auth_admission.buckets(kind,digest,attempts,expires_at,blocked_until) VALUES($1,$2,$3,$4,$5) ON CONFLICT(kind,digest) DO UPDATE SET attempts=EXCLUDED.attempts,expires_at=EXCLUDED.expires_at,blocked_until=EXCLUDED.blocked_until",[kind,keys[i],attempts,expires,until]);
     if(saved.rowCount!==1)throw Error("Admission bucket write failed");
    }
    if((await c.query("INSERT INTO fmr_auth_admission.leases(lease_id,acquired_at) VALUES($1,$2)",[leaseId,now])).rowCount!==1)throw Error("Admission lease write failed");
    return {status:200 as const};
   });
   if(result.status!==200)return result;
   let releasing:Promise<void>|undefined,charged=false,charging:Promise<ChargeResult>|undefined;
   // Assertion lookup is covered by this same lease; only the trusted adapter
   // may resolve and charge one account, without charging the source IP again.
   const chargeAccount=(email:unknown):Promise<ChargeResult>=>{
    if(!assertion||charged||releasing||!enabled(process.env)||!emailInput(email)||pending>=MAX_PENDING)return Promise.resolve(unavailable());
    charged=true;pending++;
    charging=transaction(pool,async c=>{
     await lock(c);
     if(one(countSchema,await c.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases WHERE lease_id=$1",[leaseId])).n!==1)return unavailable();
     const {now}=one(z.strictObject({now:z.date()}),await c.query("SELECT clock_timestamp() AS now"));
     const instant=now.getTime();
     const canonical=one(z.strictObject({email:z.string().min(1)}),await c.query("SELECT lower(btrim($1::text)) AS email",[email]));
     const digest=hash(secret,"account",canonical.email);
     await c.query("DELETE FROM fmr_auth_admission.buckets WHERE expires_at<=$1",[now]);
     const buckets=z.array(bucketSchema).parse((await c.query("SELECT kind,digest,attempts,expires_at,blocked_until FROM fmr_auth_admission.buckets WHERE kind='account' AND digest=$1",[digest])).rows);
     const old=buckets[0],blocked=(old?.blocked_until.getTime()??0)-instant;
     if(blocked>0)return throttled(blocked);
     const total=one(countSchema,await c.query("SELECT count(*)::int AS n FROM fmr_auth_admission.buckets")).n;
     if(total+(old?0:1)>MAX_KEYS)return unavailable();
     const attempts=(old?.attempts??0)+1,expires=old?.expires_at??new Date(instant+WINDOW);
     const delay=attempts<policies.account?0:Math.min(MAX_COOLDOWN,2000*2**Math.min(5,attempts-policies.account));
     const until=new Date(Math.min(expires.getTime(),instant+delay));
     const saved=await c.query("INSERT INTO fmr_auth_admission.buckets(kind,digest,attempts,expires_at,blocked_until) VALUES('account',$1,$2,$3,$4) ON CONFLICT(kind,digest) DO UPDATE SET attempts=EXCLUDED.attempts,expires_at=EXCLUDED.expires_at,blocked_until=EXCLUDED.blocked_until",[digest,attempts,expires,until]);
     if(saved.rowCount!==1)throw Error("Assertion account charge failed");
     return {status:200 as const};
    }).catch(()=>unavailable()).finally(()=>{pending--;});
    return charging;
   };
   return {status:200,...(assertion?{chargeAccount}:{}),release:()=>releasing??=(async()=>{
    if(charging)await charging;
    await transaction(pool,async c=>{
    await lock(c);
    if((await c.query("DELETE FROM fmr_auth_admission.leases WHERE lease_id=$1",[leaseId])).rowCount!==1)throw Error("Admission release unconfirmed");
    });
   })()};
  }catch{return unavailable();}finally{pending--;}
 };
}

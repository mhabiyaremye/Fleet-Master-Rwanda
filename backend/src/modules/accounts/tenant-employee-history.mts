import {z} from "zod";
import {positiveBigintIdSchema as id,operationalRoleSchema as role} from "./account-contracts.cjs";
import {verifyTenantToken} from "../../middleware/tenant-authentication.js";
import {resolveOrganizationContext} from "../../middleware/organization-context.js";
import {assertTenantRuntime} from "../../config/tenant-runtime-guard.js";
import {enterRestrictedOperationalRole} from "../../middleware/tenant-transaction.js";
type QueryResult={rows:unknown[];command?:string};
type Client={query:(sql:string,values?:unknown[])=>Promise<QueryResult>;release:(destroy?:boolean)=>void};
type Pool={connect:()=>Promise<Client>};
const counter=z.string().refine(v=>/^(0|[1-9]\d{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n);
const cursor=z.union([z.literal("-1"),counter]);
const kindSchema=z.enum(["assignments","trips","audit"]);
export const historyInputSchema=z.strictObject({after:cursor.optional(),limit:z.string().refine(v=>/^[1-9]\d{0,2}$/.test(v)&&Number(v)<=100).optional()});
const identity=z.strictObject({identity:z.strictObject({userId:z.number().int().positive().max(2147483647),sid:z.uuid()}),organizationId:id});
const assignment=z.strictObject({cursor:id,vehicleId:z.number().int().positive(),assignedAt:z.string().min(1),unassignedAt:z.string().min(1).nullable(),reason:z.string().nullable()});
const trip=z.strictObject({cursor:id,vehicleId:z.number().int().positive(),assignmentId:id,purpose:z.string(),origin:z.string(),destination:z.string(),departureDate:z.iso.date(),returnDate:z.iso.date(),status:z.enum(["completed","cancelled","rejected"])});
const event=z.strictObject({cursor:counter,source:z.enum(["decision","lifecycle"]),actorMembershipId:id,action:z.enum(["approve","reject","deactivate","reactivate"]),previousStatus:z.enum(["pending","approved","deactivated"]),nextStatus:z.enum(["approved","rejected","deactivated"]),previousRole:role.nullable(),nextRole:role.nullable(),revokedSessions:counter.nullable(),occurredAt:z.iso.datetime()}).refine(e=>{
 if(e.source==="decision")return e.cursor==="0"&&e.previousStatus==="pending"&&e.revokedSessions===null&&(e.action==="approve"?e.nextStatus==="approved"&&e.nextRole!==null:e.action==="reject"&&e.nextStatus==="rejected"&&e.previousRole===e.nextRole);
 return e.cursor!=="0"&&e.previousRole!==null&&e.previousRole===e.nextRole&&e.revokedSessions!==null&&(e.action==="deactivate"?e.previousStatus==="approved"&&e.nextStatus==="deactivated":e.action==="reactivate"&&e.previousStatus==="deactivated"&&e.nextStatus==="approved"&&e.revokedSessions==="0");
});
const denial=z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_AUDIT_QUERY","AUDIT_ACCESS_DENIED","AUDIT_NOT_FOUND"])});
const audit=z.strictObject({ok:z.literal(true),organizationId:id,targetMembershipId:id,events:z.array(event).max(100),nextCursor:counter.nullable()});
const readerGuard=z.strictObject({effective:z.literal("fleet_master_audit_reader"),login:z.literal("fleet_master_audit_reader"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
const failure=(code:string)=>({ok:false as const,code});
async function readTransaction<T>(pool:Pool,work:(c:Client)=>Promise<T>):Promise<T>{
 const c=await pool.connect();let begun=false,destroy=false;
 try{
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");begun=true;
  await c.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='10s'; SET LOCAL TIME ZONE 'UTC'");
  const result=await work(c);
  if((await c.query("ROLLBACK")).command!=="ROLLBACK")throw Error("Read rollback not confirmed");
  begun=false;return result;
 }catch(e){destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}throw e;}
 finally{c.release(destroy);}
}
function verifyPage(rows:{cursor:string}[],after:string,limit:number,next:string|null){
 if(rows.length>limit||rows.some((r,i)=>BigInt(r.cursor)<=BigInt(i===0?after:rows[i-1]!.cursor))||
 (next!==null&&(rows.length!==limit||next!==rows.at(-1)?.cursor)))throw Error("Invalid history page");
}
export async function employeeHistory(runtime:Pool,reader:Pool,secret:string,token:unknown,target:unknown,kind:unknown,query:unknown){
 const t=id.safeParse(target),k=kindSchema.safeParse(kind),q=historyInputSchema.safeParse(query);
 if(!t.success||!k.success||!q.success)return failure("INVALID_HISTORY_QUERY");
 const after=q.data.after??(k.data==="audit"?"-1":"0"),limit=Number(q.data.limit??"15");
 if(k.data!=="audit"&&after==="-1")return failure("INVALID_HISTORY_QUERY");
 const authenticate=()=>identity.safeParse(typeof token==="string"?verifyTenantToken(token,secret):null);
 const access=authenticate();if(!access.success)return failure("HISTORY_ACCESS_DENIED");
 const a=access.data;
 const allowed=async(c:Client)=>{
  const ctx=await resolveOrganizationContext(c,a.identity,a.organizationId);
  return ctx?.role==="admin"?ctx:null;
 };
 if(process.env.TENANT_ONLY_MODE!=="true")return failure("HISTORY_ACCESS_DENIED");
 // Audit uses only the dedicated function; independent live runtime pre/post checks.
 const result=await readTransaction(runtime,async c=>{
  await assertTenantRuntime(c);
  const ctx=await allowed(c);if(!ctx)return failure("HISTORY_ACCESS_DENIED");
  let page;
  if(k.data==="audit"){
   const read=await readTransaction(reader,async rc=>{
    const g=await rc.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
    EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
    readerGuard.parse(g.rows[0]);if(g.rows.length!==1)throw Error("Invalid reader role");
    const r=await rc.query("SELECT fmr_membership.read_audit_history($1::uuid,$2::integer,$3::bigint,$4::bigint,$5::bigint,$6::integer) AS result",[a.identity.sid,a.identity.userId,a.organizationId,t.data,after,limit]);
    if(r.rows.length!==1)throw Error("Invalid audit cardinality");
    return z.strictObject({result:z.union([audit,denial])}).parse(r.rows[0]).result;
   });
   if(!read.ok)return failure(read.code==="AUDIT_NOT_FOUND"?"HISTORY_NOT_FOUND":read.code==="AUDIT_ACCESS_DENIED"?"HISTORY_ACCESS_DENIED":"INVALID_HISTORY_QUERY");
   if(read.organizationId!==a.organizationId||read.targetMembershipId!==t.data||read.events.some(e=>e.actorMembershipId===t.data))throw Error("Invalid audit identity");
   page={rows:read.events,nextCursor:read.nextCursor};
  }else{
   const scope=await c.query("SELECT current_setting('fmr.organization_id',true) AS org,current_setting('fmr.membership_id',true) AS member");
   const initial=z.strictObject({org:z.string().nullable(),member:z.string().nullable()}).parse(scope.rows[0]);
   if(initial.org||initial.member)throw Error("Contaminated tenant scope");
   await c.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[ctx.organizationId,ctx.membershipId]);
   await enterRestrictedOperationalRole(c,"read");
   const exists=await c.query("SELECT membership_id FROM public.organization_memberships WHERE organization_id=$1 AND membership_id=$2",[a.organizationId,t.data]);
   if(exists.rows.length!==1){await c.query("RESET ROLE");return failure("HISTORY_NOT_FOUND");}
   const sql=k.data==="assignments"?
    'SELECT assignment_id::text AS cursor,vehicle_id AS "vehicleId",assigned_at::text AS "assignedAt",unassigned_at::text AS "unassignedAt",unassignment_reason AS reason FROM public.vehicle_assignment_history WHERE organization_id=$1 AND driver_membership_id=$2 AND assignment_id>$3 ORDER BY assignment_id LIMIT $4':
    'SELECT trip_id::text AS cursor,vehicle_id AS "vehicleId",assignment_id::text AS "assignmentId",purpose,origin,destination,departure_date::text AS "departureDate",return_date::text AS "returnDate",status FROM public.trips WHERE organization_id=$1 AND (driver_membership_id=$2 OR planned_by_membership_id=$2) AND status IN (\'completed\',\'cancelled\',\'rejected\') AND trip_id>$3 ORDER BY trip_id LIMIT $4';
   const r=await c.query(sql,[a.organizationId,t.data,after,limit+1]);
   const records=(k.data==="assignments"?z.array(assignment):z.array(trip)).parse(r.rows);
   const visible=records.slice(0,limit);
   page={rows:visible,nextCursor:records.length>limit?visible.at(-1)!.cursor:null};
   await c.query("RESET ROLE");await assertTenantRuntime(c);
   const final=z.strictObject({org:z.string(),member:z.string()}).parse((await c.query("SELECT current_setting('fmr.organization_id',true) AS org,current_setting('fmr.membership_id',true) AS member")).rows[0]);
   if(final.org!==ctx.organizationId||final.member!==ctx.membershipId)throw Error("History scope changed");
  }
  verifyPage(page.rows,after,limit,page.nextCursor);
  const current=await allowed(c);
  if(!current||current.membershipId!==ctx.membershipId||!authenticate().success)return failure("HISTORY_ACCESS_DENIED");
  return {ok:true as const,organizationId:a.organizationId,targetMembershipId:t.data,kind:k.data,...page};
 });
 return authenticate().success?result:failure("HISTORY_ACCESS_DENIED");
}

// ADM-04B: trusted restricted executor only, no general-runtime fallback.
import {z} from "zod";
import {verifyTenantToken} from "../../middleware/tenant-authentication.js";
import {positiveBigintIdSchema,operationalRoleSchema,accountStatusSchema} from "./account-contracts.cjs";

type QueryResult={rows:unknown[];command?:string};
type Client={query:(sql:string,values?:unknown[])=>Promise<QueryResult>;release:(destroy?:boolean)=>void};
type Pool={connect:()=>Promise<Client>};
// Guard lexical form before conversion in each independent validator.
// Expected versions reserve one increment; stored counters may reach INT8_MAX.
const canonicalCounter=(value:string,max:bigint):boolean=>/^(0|[1-9]\d{0,18})$/.test(value)&&BigInt(value)<=max;
const counter=z.string().refine(v=>canonicalCounter(v,9223372036854775807n));
const expectedVersion=z.string().refine(v=>canonicalCounter(v,9223372036854775806n));
const operation=z.uuid().refine(v=>v===v.toLowerCase());
export const lifecycleInputSchema=z.strictObject({action:z.enum(["deactivate","reactivate"]),expectedVersion,operationId:operation});
const accessSchema=z.strictObject({identity:z.strictObject({userId:z.number().int().min(1).max(2147483647),sid:z.uuid()}),organizationId:positiveBigintIdSchema});
const denialSchema=z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_MEMBERSHIP_LIFECYCLE","MEMBERSHIP_ACCESS_DENIED","MEMBERSHIP_NOT_FOUND","MEMBERSHIP_STATE_CONFLICT","MEMBERSHIP_CUSTODY_CONFLICT"])});
const currentSchema=z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,targetMembershipId:positiveBigintIdSchema,version:counter,status:accountStatusSchema});
const eventSchema=z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,targetMembershipId:positiveBigintIdSchema,actorMembershipId:positiveBigintIdSchema,operationId:operation,version:positiveBigintIdSchema,action:z.enum(["deactivate","reactivate"]),previousStatus:z.enum(["approved","deactivated"]),nextStatus:z.enum(["approved","deactivated"]),role:operationalRoleSchema,revokedSessions:counter,occurredAt:z.iso.datetime()}).refine(e=>e.actorMembershipId!==e.targetMembershipId&&(e.action==="deactivate"?e.previousStatus==="approved"&&e.nextStatus==="deactivated":e.previousStatus==="deactivated"&&e.nextStatus==="approved"&&e.revokedSessions==="0"));
type Denial=z.infer<typeof denialSchema>;
type Current=z.infer<typeof currentSchema>;
type Event=z.infer<typeof eventSchema>;
type Result=Denial|Current|Event;
type Work={kind:"current"}|{kind:"operation";operationId:unknown}|{kind:"transition";body:unknown};
const deny=(code:Denial["code"]):Denial=>({ok:false,code});
const executorSchema=z.strictObject({effective:z.literal("fleet_master_membership_executor"),login:z.literal("fleet_master_membership_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
export async function membershipLifecycle(pool:Pool,secret:string,token:unknown,requestedId:unknown,work:Work):Promise<Result>{
 const id=positiveBigintIdSchema.safeParse(requestedId);
 if(!id.success)return deny("INVALID_MEMBERSHIP_LIFECYCLE");
 const input=work.kind==="transition"?lifecycleInputSchema.safeParse(work.body):null;
 const op=work.kind==="operation"?operation.safeParse(work.operationId):null;
 if(input&&!input.success||op&&!op.success)return deny("INVALID_MEMBERSHIP_LIFECYCLE");
 const body=input?.success?input.data:null;
 const opId=op?.success?op.data:null;
 const authenticate=()=>accessSchema.safeParse(typeof token==="string"?verifyTenantToken(token,secret):null);
 const access=authenticate();if(!access.success)return deny("MEMBERSHIP_ACCESS_DENIED");
 const {identity,organizationId}=access.data;
 const client=await pool.connect();let begun=false,committing=false,destroy=false;
 try{
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited
   FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!executorSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted membership executor required");}
  const params=[identity.sid,identity.userId,organizationId,id.data];
  const response=body?await client.query("SELECT fmr_membership.transition_lifecycle($1::uuid,$2::integer,$3::bigint,$4::bigint,$5::text,$6::bigint,$7::uuid) AS result",[...params,body.action,body.expectedVersion,body.operationId]):
   await client.query("SELECT fmr_membership.read_lifecycle($1::uuid,$2::integer,$3::bigint,$4::bigint,$5::uuid) AS result",[...params,opId]);
  if(response.rows.length!==1)throw Error("Unexpected lifecycle cardinality");
  const schema=work.kind==="current"?z.union([denialSchema,currentSchema]):z.union([denialSchema,eventSchema]);
  const result=z.strictObject({result:schema}).parse(response.rows[0]).result;
  const rollback=async()=>{const q=await client.query("ROLLBACK");begun=false;if(q.command!=="ROLLBACK"){destroy=true;throw Error("Rollback not confirmed");}};
  if(!result.ok){await rollback();return result;}
  if(result.organizationId!==organizationId||result.targetMembershipId!==id.data)throw Error("Unexpected lifecycle identity");
  if(body&&(!("action" in result)||result.action!==body.action||result.operationId!==body.operationId||BigInt(result.version)!==BigInt(body.expectedVersion)+1n))throw Error("Unexpected lifecycle transition");
  if(opId&&(!("operationId" in result)||result.operationId!==opId))throw Error("Unexpected lifecycle operation");
  if(!authenticate().success){await rollback();return deny("MEMBERSHIP_ACCESS_DENIED");}
  if(work.kind!=="transition"){await rollback();return result;}
  committing=true;const committed=await client.query("COMMIT");if(committed.command!=="COMMIT")throw Error("Lifecycle commit not confirmed");
  begun=false;committing=false;return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Lifecycle outcome unconfirmed; do not replay",{cause:e});}
  let rolled=false;
  if(begun){try{rolled=(await client.query("ROLLBACK")).command==="ROLLBACK";if(!rolled)destroy=true;}catch{destroy=true;}}
  else destroy=true;
  if(rolled&&typeof e==="object"&&e!==null&&"code" in e&&e.code==="FM001")return deny("MEMBERSHIP_ACCESS_DENIED");
  throw e;
 }finally{client.release(destroy);}
}

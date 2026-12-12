// Unmounted application interface. A separately provisioned trusted executor
// pool is required; do not reuse the general runtime pool or expose raw SQL.
import {z} from "zod";
import {verifyTenantToken} from "../../middleware/tenant-authentication.js";
import {positiveBigintIdSchema,operationalRoleSchema} from "./account-contracts.cjs";
import {membershipDecisionSchema} from "./tenant-membership-decision.mts";
import type {DecisionResult,MembershipDecisionProposal} from "./tenant-membership-decision.mts";

type QueryResult={rows:unknown[];command?:string};
type ExecutorClient={query:(sql:string,values?:unknown[])=>Promise<QueryResult>;release:(destroy?:boolean)=>void};
type ExecutorPool={connect:()=>Promise<ExecutorClient>};
type Result=Extract<DecisionResult,{ok:false}>|Readonly<{ok:true;proposal:MembershipDecisionProposal;decidedAt:string}>;
const accessSchema=z.strictObject({identity:z.strictObject({userId:z.number().int().min(1).max(2147483647),sid:z.uuid()}),organizationId:positiveBigintIdSchema});
const proposalSchema=z.strictObject({
 organizationId:positiveBigintIdSchema,actorMembershipId:positiveBigintIdSchema,targetMembershipId:positiveBigintIdSchema,
 action:z.enum(["approve","reject"]),expectedStatus:z.literal("pending"),nextStatus:z.enum(["approved","rejected"]),
 previousRole:operationalRoleSchema.nullable(),nextRole:operationalRoleSchema.nullable()
});
const resultSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.enum(["INVALID_MEMBERSHIP_DECISION","MEMBERSHIP_ACCESS_DENIED","MEMBERSHIP_NOT_FOUND","MEMBERSHIP_STATE_CONFLICT"])}),
 z.strictObject({ok:z.literal(true),proposal:proposalSchema,decidedAt:z.iso.datetime()})
]);
const denial=(code:Extract<DecisionResult,{ok:false}>["code"]):Result=>Object.freeze({ok:false,code});
export async function decideTenantMembership(pool:ExecutorPool,secret:string,token:unknown,requestedId:unknown,body:unknown):Promise<Result>{
 const id=positiveBigintIdSchema.safeParse(requestedId),input=membershipDecisionSchema.safeParse(body);
 if(!id.success||!input.success)return denial("INVALID_MEMBERSHIP_DECISION");
 const authenticate=()=>accessSchema.safeParse(typeof token==="string"?verifyTenantToken(token,secret):null);
 const access=authenticate();
 if(!access.success)return denial("MEMBERSHIP_ACCESS_DENIED");
 const {identity,organizationId}=access.data;
 const client=await pool.connect();let begun=false,committing=false,destroy=false;
 try{
  await client.query("BEGIN");begun=true;
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
   EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited
   FROM pg_roles WHERE rolname=current_user`);
  const safe=z.strictObject({effective:z.literal("fleet_master_membership_executor"),login:z.literal("fleet_master_membership_executor"),
   rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
  if(guard.rows.length!==1||!safe.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted membership executor required");}
  const response=await client.query("SELECT fmr_membership.decide($1::uuid,$2::integer,$3::bigint,$4::bigint,$5::text,$6::text) AS decision",
   [identity.sid,identity.userId,organizationId,id.data,input.data.action,input.data.action==="approve"?input.data.role:null]);
  const envelope=z.strictObject({decision:resultSchema}).parse(response.rows[0]);
  if(response.rows.length!==1)throw Error("Unexpected membership decision cardinality");
  const result=envelope.decision;
  const rollback=async()=>{const q=await client.query("ROLLBACK");begun=false;if(q.command!=="ROLLBACK"){destroy=true;throw Error("Rollback not confirmed");}};
  if(!result.ok){await rollback();return Object.freeze(result);}
  const p=result.proposal;
  if(p.organizationId!==organizationId||p.targetMembershipId!==id.data||p.actorMembershipId===p.targetMembershipId||p.action!==input.data.action||
   (input.data.action==="approve"?(p.nextStatus!=="approved"||p.nextRole!==input.data.role):(p.nextStatus!=="rejected"||p.nextRole!==p.previousRole)))throw Error("Unexpected membership decision identity");
  if(!authenticate().success){await rollback();return denial("MEMBERSHIP_ACCESS_DENIED");}
  committing=true;const committed=await client.query("COMMIT");
  if(committed.command!=="COMMIT")throw Error("Membership commit not confirmed");
  begun=false;committing=false;
  return Object.freeze({ok:true,proposal:Object.freeze(p),decidedAt:result.decidedAt});
 }catch(e){
  if(committing){destroy=true;throw new Error("Membership decision outcome unknown; do not replay",{cause:e});}
  let rolled=false;
  if(begun){try{rolled=(await client.query("ROLLBACK")).command==="ROLLBACK";if(!rolled)destroy=true;}catch{destroy=true;}}
  else destroy=true;
  if(rolled&&typeof e==="object"&&e!==null&&"code" in e&&e.code==="FM001")return denial("MEMBERSHIP_ACCESS_DENIED");
  throw e;
 }finally{client.release(destroy);}
}

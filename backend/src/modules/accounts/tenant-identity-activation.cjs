"use strict";
const jwt=require("jsonwebtoken");
const {z}=require("zod");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const issuer="fmr-disposable-identity-verifier",audience="fmr-disposable-new-account-activation";
const subject=z.string().regex(/^[1-9]\d{0,9}$/).refine(v=>Number(v)<=2147483647);
const assertionSchema=z.strictObject({iss:z.literal(issuer),aud:z.literal(audience),jti:z.uuid(),sub:subject,
 iat:z.number().int().positive(),exp:z.number().int().positive(),
 invitationId:z.uuid(),organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,
 email:z.string().min(3).max(254).refine(v=>Buffer.byteLength(v,"utf8")<=254&&v===v.toLowerCase()&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
 emailVerified:z.literal(true)});
const guardSchema=z.strictObject({effective:z.literal("fleet_master_identity_verify_executor"),login:z.literal("fleet_master_identity_verify_executor"),rolsuper:z.literal(false),rolbypassrls:z.literal(false),rolcreaterole:z.literal(false),rolcreatedb:z.literal(false),rolreplication:z.literal(false),rolinherit:z.literal(false),inherited:z.literal(false)});
const resultSchema=z.discriminatedUnion("ok",[
 z.strictObject({ok:z.literal(false),code:z.literal("IDENTITY_VERIFICATION_DENIED")}),
 z.strictObject({ok:z.literal(true),organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,accountStatus:z.literal("approved"),membershipStatus:z.literal("pending")})
]);
const denied=()=>({ok:false,code:"IDENTITY_VERIFICATION_DENIED"});
function readAssertion(assertion,key){
 if(typeof assertion!=="string"||assertion.length>4096||!Buffer.isBuffer(key)||key.length<32)return null;
 try{
  const checked=assertionSchema.safeParse(jwt.verify(assertion,key,{algorithms:["HS256"],issuer,audience,maxAge:"5m"}));
  if(!checked.success)return null;
  const a=checked.data,now=Math.floor(Date.now()/1000);
  return a.iat<=now&&a.exp>now&&a.exp>a.iat&&a.exp-a.iat<=300?a:null;
 }catch{return null;}
}
// CI verifier key is supplied only by trusted test code. This adapter is
// deliberately unmounted. No real mailbox verification or public endpoint.
async function activateVerifiedIdentity(pool,verifierKey,assertion){
 if(process.env.CI!=="true"||process.env.RUN_PRODUCT03C_INTEGRATION!=="1"||process.env.NODE_ENV==="production"||process.env.DATABASE_URL)throw Error("Disposable identity verification only");
 const a=readAssertion(assertion,verifierKey);
 if(!a)return denied();
 const client=await pool.connect();let committing=false,destroy=false;
 try{
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  const guard=await client.query(`SELECT current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
  EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited FROM pg_roles WHERE rolname=current_user`);
  if(guard.rows.length!==1||!guardSchema.safeParse(guard.rows[0]).success){destroy=true;throw Error("Restricted identity verification executor required");}
  const q=await client.query("SELECT fmr_onboarding.activate_verified_identity($1::uuid,$2::uuid,$3::bigint,$4::bigint,$5::integer,$6::text,$7::bigint,$8::bigint) AS result",[a.jti,a.invitationId,a.organizationId,a.membershipId,Number(a.sub),a.email,a.iat,a.exp]);
  if(q.rows.length!==1)throw Error("Unexpected identity verification cardinality");
  const result=resultSchema.parse(q.rows[0].result);
  if(result.ok&&(result.organizationId!==a.organizationId||result.membershipId!==a.membershipId))throw Error("Identity verification scope mismatch");
  if(!result.ok||!readAssertion(assertion,verifierKey)){
   if((await client.query("ROLLBACK")).command!=="ROLLBACK"){destroy=true;throw Error("Rollback unconfirmed");}
   return denied();
  }
  committing=true;
  if((await client.query("COMMIT")).command!=="COMMIT")throw Error("Identity verification commit unconfirmed");
  return result;
 }catch(e){
  if(committing){destroy=true;throw Error("Identity verification outcome unknown; do not retry");}
  try{if((await client.query("ROLLBACK")).command!=="ROLLBACK")destroy=true;}catch{destroy=true;}
  if(!destroy&&e?.code==="FM001")return denied();
  throw e;
 }finally{client.release(destroy);}
}
module.exports={activateVerifiedIdentity};

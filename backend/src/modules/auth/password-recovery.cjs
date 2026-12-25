"use strict";
const {argon2,randomBytes,timingSafeEqual,createHash}=require("node:crypto");
const bcrypt=require("bcryptjs");
const {candidateEnabled}=require("../../config/privileged-mfa-candidate.js");
const {Pool}=require("pg");
const {admissionIntegrationAllowed,trustedDirectSourceIp}=require("./shared-auth-admission.mts");
const {generateSessionCredential,isSessionCredential}=require("./session-credential.js");
const {createRequestBoundary,fail,unavailable}=require("./opaque-request-boundary.js");
const validEmail=e=>typeof e==="string"&&Buffer.byteLength(e,"utf8")<=1024&&Buffer.byteLength(e.replace(/^ +| +$/g,""),"utf8")<=254&&/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(e.replace(/^ +| +$/g,""));
const digest=token=>createHash("sha256").update("fmr:password-reset:v1\0","ascii").update(token,"ascii").digest();
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06C_INTEGRATION==="1";
const format=/^fmr-argon2id-v1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;
const decode=(v,n)=>{const b=Buffer.from(v,"base64url");return b.length===n&&b.toString("base64url")===v?b:null;};
// Candidate parameters only. Benchmarks and a reviewed production blocklist are gates.
const derive=(password,salt)=>new Promise((ok,fail)=>argon2("argon2id",{message:Buffer.from(password,"utf8"),nonce:salt,memory:19456,passes:2,parallelism:1,tagLength:32},(e,v)=>e?fail(e):ok(v)));
const validText=p=>typeof p==="string"&&Buffer.byteLength(p,"utf8")<=1024&&!/[\u0000\uD800-\uDFFF]/u.test(p);
function createPasswordPolicy(blocklist){
 if(!(blocklist instanceof Set)||!blocklist.size||[...blocklist].some(x=>typeof x!=="string"))throw Error("Explicit synthetic blocklist required");
 const blocked=new Set([...blocklist].map(p=>p.normalize("NFC").toLowerCase()));
 return p=>validText(p)&&[...p].length>=15&&[...p].length<=256&&!blocked.has(p.normalize("NFC").toLowerCase());
}
async function hashResetPassword(password,policy){
 if(!enabled()||typeof argon2!=="function"||!policy(password))throw Error("Recovery password unavailable");
 const salt=randomBytes(16),tag=await derive(password,salt);
 return "fmr-argon2id-v1$"+salt.toString("base64url")+"$"+tag.toString("base64url");
}
// Dormant paired verifier: legacy login routes remain unchanged. Never silently
// accept a bcrypt suffix beyond its 72-byte limit.
async function verifyRecoveryPassword(password,stored){
 if(!enabled()||!validText(password)||typeof stored!=="string")return false;
 const match=format.exec(stored);
 if(match){const salt=decode(match[1],16),tag=decode(match[2],32);return Boolean(salt&&tag&&timingSafeEqual(await derive(password,salt),tag));}
 if(Buffer.byteLength(password,"utf8")>72||!/^\$2[aby]\$(?:10|11|12|13|14)\$[./A-Za-z0-9]{53}$/.test(stored))return false;
 return bcrypt.compare(password,stored);
}
// One candidate verifier for recovery-produced Argon2id hashes and existing
// bcrypt hashes. Run both KDF families, including on absent/malformed records,
// to avoid a trivial hash-family/account-existence timing distinction. Exact
// timing equality is not claimed; cost benchmarking remains a release gate.
const bcryptFormat=/^\$2[aby]\$(?:10|11|12|13|14)\$[./A-Za-z0-9]{53}$/;
function isCandidatePasswordHash(stored){
 if(typeof stored!=="string")return false;
 const match=format.exec(stored);
 return bcryptFormat.test(stored)||Boolean(match&&decode(match[1],16)&&decode(match[2],32));
}
let candidateDummies;
async function verifyCandidatePassword(password,stored){
 if(!candidateEnabled()||!enabled())return false;
 if(!candidateDummies)candidateDummies=Promise.all([
  bcrypt.hash(randomBytes(32).toString("base64url"),10),
  hashResetPassword(randomBytes(32).toString("base64url"),()=>true)
 ]);
 const [dummyBcrypt,dummyArgon]=await candidateDummies;
 const valid=validText(password)&&password.length>0;
 const value=valid?password:"invalid-candidate-input";
 const bcryptInput=Buffer.byteLength(value,"utf8")<=72;
 const bcryptStored=typeof stored==="string"&&bcryptFormat.test(stored);
 const argonStored=typeof stored==="string"&&format.test(stored)&&isCandidatePasswordHash(stored);
 const [bcryptMatch,argonMatch]=await Promise.all([
  bcrypt.compare(bcryptInput?value:"invalid-bcrypt-length",bcryptStored&&bcryptInput?stored:dummyBcrypt),
  verifyRecoveryPassword(value,argonStored?stored:dummyArgon)
 ]);
 return valid&&((bcryptStored&&bcryptInput&&bcryptMatch)||(argonStored&&argonMatch));
}
function createRecoveryPool(){
 if(!enabled())throw Error("Disposable recovery CI only");
 const pool=new Pool({host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_recovery",password:"ci_only_recovery",ssl:false,max:4,connectionTimeoutMillis:1500,query_timeout:5000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Recovery integration connection failed"));
 return pool;
}
async function assertBoundary(c){
 const {rows:[r]}=await c.query(`SELECT current_database() AS db,current_user AS effective,session_user AS login,
 rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited,
 has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE,REFERENCES') AS account_access,
 has_any_column_privilege(current_user,'public.user_sessions','SELECT,INSERT,UPDATE,REFERENCES') AS session_access,
 has_any_column_privilege(current_user,'fmr_recovery.reset_token','SELECT,INSERT,UPDATE,REFERENCES') AS token_access,
 has_table_privilege(current_user,'public.users','DELETE,TRUNCATE,TRIGGER') AS account_write,
 has_table_privilege(current_user,'public.user_sessions','DELETE,TRUNCATE,TRIGGER') AS session_write,
 has_table_privilege(current_user,'fmr_recovery.reset_token','DELETE,TRUNCATE,TRIGGER') AS token_write,
 has_schema_privilege(current_user,'public','CREATE') AS public_create,
 has_schema_privilege(current_user,'fmr_recovery','CREATE') AS recovery_create,
 has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
 has_function_privilege(current_user,'fmr_recovery.issue(text,bytea)','EXECUTE') AS can_issue,
 has_function_privilege(current_user,'fmr_recovery.consume(bytea,text)','EXECUTE') AS can_consume
 FROM pg_roles WHERE rolname=current_user`);
 if(!r||r.db!=="fleet_master_assignment_test"||r.effective!=="fleet_master_recovery"||r.login!==r.effective||r.can_issue!==true||r.can_consume!==true||
 ["rolsuper","rolbypassrls","rolcreaterole","rolcreatedb","rolreplication","rolinherit","inherited","account_access","session_access","token_access","account_write","session_write","token_write","public_create","recovery_create","database_create"].some(k=>r[k]!==false))throw Error("Recovery capability boundary failed");
}
async function transaction(pool,sql,params){
 let c,begun=false,destroy=false;
 try{
  if(!enabled())throw Error("Recovery unavailable");
  c=await pool.connect();
  await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  await assertBoundary(c);
  const r=await c.query(sql,params);
  if(r.rows.length!==1||typeof r.rows[0].ok!=="boolean")throw Error("Invalid recovery result");
  const committed=await c.query("COMMIT");begun=false;
  if(committed.command!=="COMMIT")throw Error("Recovery commit unconfirmed");
  return r.rows[0].ok;
 }catch{destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}throw Error("Recovery outcome unconfirmed");}
 finally{if(c)c.release(destroy);}
}
const issueSql="SELECT fmr_recovery.issue($1::text,$2::bytea) AS ok";
const consumeSql="SELECT fmr_recovery.consume($1::bytea,$2::text) AS ok";
function createRecoveryHandlers({pool,acquire,expectedOrigin,policy,deliverSynthetic}){
 if(!enabled()||!pool||typeof acquire!=="function"||typeof policy!=="function"||typeof deliverSynthetic!=="function")throw Error("Disposable recovery configuration required");
 const boundary=createRequestBoundary(expectedOrigin);
 const generic=res=>res.status(202).json({success:true,message:"If the account is eligible, recovery instructions will be sent."});
 const invalid=res=>fail(res,400,"RECOVERY_INVALID","Recovery request is invalid or expired.");
 async function admitted(req,res,operation,email,work){
  const sourceIp=trustedDirectSourceIp(req);if(!enabled()||!sourceIp)return unavailable(res);
  let lease,outcome;
  try{
   const a=await acquire({operation,email,sourceIp});
   if(a.status===429&&Number.isInteger(a.retryAfter)&&a.retryAfter>=1&&a.retryAfter<=300){res.set("Retry-After",String(a.retryAfter));return fail(res,429,"AUTH_THROTTLED","Try again later.");}
   if(a.status!==200||typeof a.release!=="function")return unavailable(res);
   lease=a;outcome=await work();
  }catch{outcome=null;}
  finally{if(lease)try{await lease.release();}catch{outcome=null;}}
  if(outcome===null||outcome===undefined)return unavailable(res);
  return outcome;
 }
 async function request(req,res){
  if(!boundary(req,res,true))return;
  if(!req.body||Object.keys(req.body).length!==1||!validEmail(req.body.email))return invalid(res);
  const email=req.body.email;
  const result=await admitted(req,res,"recover",email,async()=>{
   const token=generateSessionCredential();
   const issued=await transaction(pool,issueSql,[email,digest(token)]);
   return {issued,token};
  });
  // Never publish a token before the issue transaction and lease release confirm.
  if(!result||typeof result.issued!=="boolean")return;
  if(result.issued){
   // Only an injected synthetic sink is allowed; never return token to HTTP.
   // No retry on delivery uncertainty; a new request supersedes this token.
   try{await deliverSynthetic({email:email.replace(/^ +| +$/g,""),token:result.token});}catch{}
  }
  return generic(res);
 }
 async function consume(req,res){
  if(!boundary(req,res,true))return;
  const input=req.body;
  if(!input||Object.keys(input).length!==2||!isSessionCredential(input.token)||!policy(input.newPassword))return invalid(res);
  const tokenDigest=digest(input.token);
  // Confirmation budget uses a separate token-derived HMAC account bucket and
  // the same shared source-IP budget; no raw reset token in admission state.
  const result=await admitted(req,res,"reset",tokenDigest.toString("hex")+"@reset.invalid",async()=>{
   const hash=await hashResetPassword(input.newPassword,policy);
   return {consumed:await transaction(pool,consumeSql,[tokenDigest,hash])};
  });
  if(!result||typeof result.consumed!=="boolean")return;
  return result.consumed?res.status(204).end():invalid(res);
 }
 return Object.freeze({request,consume});
}
module.exports={createRecoveryPool,createRecoveryHandlers,createPasswordPolicy,hashResetPassword,verifyRecoveryPassword,isCandidatePasswordHash,verifyCandidatePassword};

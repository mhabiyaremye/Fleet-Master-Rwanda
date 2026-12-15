"use strict";
// Narrow ES256 assertion candidate for pre-provisioned disposable credentials.
// Not a general WebAuthn library, registration endpoint, or live login gate.
const {createHash,createPublicKey,verify,randomUUID,timingSafeEqual}=require("node:crypto");
const {Pool}=require("pg");
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const {generateSessionCredential,isSessionCredential,digestSessionCredential}=require("./session-credential.js");
const {readSessionCookie}=require("./session-cookie.js");
const {verifyCsrfToken}=require("./session-csrf.js");
const {VERSION,createRequestBoundary,forbidden,invalidSession,unavailable}=require("./opaque-request-boundary.js");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const sha=value=>createHash("sha256").update(value).digest();
const equal=(a,b)=>Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&timingSafeEqual(a,b);
const decode=(s,min,max)=>{
 if(typeof s!=="string"||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
 const b=Buffer.from(s,"base64url");return b.length>=min&&b.length<=max&&b.toString("base64url")===s?b:null;
};
const exact=(v,keys)=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function verifyAssertion(input,record,origin,rpId){
 try{
  if(!enabled()||!exact(input,["challengeId","credentialId","clientDataJSON","authenticatorData","signature"])||!VERSION.test(input.challengeId))return null;
  const id=decode(input.credentialId,16,256),data=decode(input.clientDataJSON,1,2048),auth=decode(input.authenticatorData,37,37),sig=decode(input.signature,8,80);
  if(!id||!data||!auth||!sig||!equal(id,record.credential_id))return null;
  const json=new TextDecoder("utf-8",{fatal:true}).decode(data);
  const client=JSON.parse(json);
  // Strict subset: exact known field set, no extensions, cross-origin or topOrigin.
  if(!(exact(client,["type","challenge","origin","crossOrigin"])||(exact(client,["type","challenge","origin","crossOrigin","other_keys_can_be_added_here"])&&typeof client.other_keys_can_be_added_here==="string"))||client.type!=="webauthn.get"||client.origin!==origin||client.crossOrigin!==false||!isSessionCredential(client.challenge))return null;
  // Reject duplicate keys and exotic alternate JSON serializations for this
  // deliberately restricted synthetic profile. Standard Chromium output is compact.
  if(JSON.stringify(client)!==json||!equal(sha(Buffer.from(client.challenge,"ascii")),record.challenge_digest))return null;
  if(!equal(auth.subarray(0,32),sha(rpId))||auth[32]!==0x05)return null; // UP + UV; no extension/backup/AT flags in this subset.
  const previous=Number(record.sign_count),count=auth.readUInt32BE(33);
  if(!Number.isSafeInteger(previous)||previous<0||previous>4294967295||count<=previous)return null;
  const key=createPublicKey({key:record.public_key,type:"spki",format:"der"});
  if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1"||!equal(key.export({type:"spki",format:"der"}),record.public_key))return null;
  if(!verify("sha256",Buffer.concat([auth,sha(data)]),key,sig))return null;
  return {id,challenge:record.challenge_digest,keyDigest:sha(record.public_key),previous,count};
 }catch{return null;}
}
function createMfaPool(){
 if(!enabled())throw Error("Disposable MFA CI only");
 const pool=new Pool({host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_mfa",password:"ci_only_mfa",ssl:false,max:4,connectionTimeoutMillis:1500,query_timeout:5000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("MFA integration connection failed"));
 return pool;
}
async function assertBoundary(c){
 const {rows:[r]}=await c.query(`SELECT current_database() AS db,current_user AS effective,session_user AS login,
 rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER')) AS inherited,
 has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE,REFERENCES') AS account_access,
 has_any_column_privilege(current_user,'public.user_sessions','SELECT,INSERT,UPDATE,REFERENCES') AS session_access,
 has_any_column_privilege(current_user,'public.organization_memberships','SELECT,INSERT,UPDATE,REFERENCES') AS membership_access,
 has_any_column_privilege(current_user,'fmr_mfa.credential','SELECT,INSERT,UPDATE,REFERENCES') AS credential_access,
 has_any_column_privilege(current_user,'fmr_mfa.step_up','SELECT,INSERT,UPDATE,REFERENCES') AS proof_access,
 has_any_column_privilege(current_user,'fmr_mfa.sensitive_event','SELECT,INSERT,UPDATE,REFERENCES') AS event_access,
 has_schema_privilege(current_user,'public','CREATE') AS public_create,has_schema_privilege(current_user,'fmr_mfa','CREATE') AS mfa_create,
 has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
 has_function_privilege(current_user,'fmr_mfa.live_context(bytea,uuid)','EXECUTE') AS private_context
 FROM pg_roles WHERE rolname=current_user`);
 if(!r||r.db!=="fleet_master_assignment_test"||r.effective!=="fleet_master_mfa"||r.login!==r.effective||
 ["rolsuper","rolbypassrls","rolcreaterole","rolcreatedb","rolreplication","rolinherit","inherited","account_access","session_access","membership_access","credential_access","proof_access","event_access","public_create","mfa_create","database_create","private_context"].some(k=>r[k]!==false))throw Error("MFA capability boundary failed");
}
async function transaction(pool,sql,params){
 let c,begun=false,destroy=false;
 try{
  if(!enabled())throw Error("MFA unavailable");
  c=await pool.connect();await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
  await c.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  await assertBoundary(c);
  const r=await c.query(sql,params);
  if(r.rows.length>1)throw Error("Invalid MFA result");
  const committed=await c.query("COMMIT");begun=false;if(committed.command!=="COMMIT")throw Error("MFA commit unconfirmed");
  return r.rows[0]??null;
 }catch{destroy=true;if(begun)try{await c.query("ROLLBACK");}catch{}throw Error("MFA outcome unconfirmed");}
 finally{if(c)c.release(destroy);}
}
function createStepUpHandlers({pool,expectedOrigin,csrfKey,acquire}){
 if(!enabled()||!pool||typeof acquire!=="function"||!Buffer.isBuffer(csrfKey)||csrfKey.length!==32||!/^https:\/\/localhost:[1-9]\d{0,4}$/.test(expectedOrigin))throw Error("Disposable localhost MFA only");
 const boundary=createRequestBoundary(expectedOrigin),key=Buffer.from(csrfKey),rpId="localhost";
 function session(req,res){
  if(!boundary(req,res,true))return null;
  if(req.headers.forwarded!==undefined||req.headers["x-forwarded-proto"]!==undefined){forbidden(res);return null;}
  const credential=readSessionCookie(req.headers.cookie),version=req.headers["x-fmr-session-version"];
  if(!credential||typeof version!=="string"||!VERSION.test(version)){invalidSession(res);return null;}
  if(!verifyCsrfToken(req.headers["x-fmr-csrf"],credential,key)){forbidden(res);return null;}
  return [digestSessionCredential(credential),version];
 }
 // Bound all operations by the existing shared admission lease. The account
 // bucket is session-digest-derived; the same direct-IP budget is shared.
 async function admitted(req,res,binding,work){
  let lease,result;
  try{
   const ip=require("./shared-auth-admission.mts").trustedDirectSourceIp(req);
   if(!ip)return unavailable(res);
   const a=await acquire({operation:"stepup",email:binding[0].toString("hex")+"@stepup.invalid",sourceIp:ip});
   if(a.status===429){res.set("Retry-After",String(a.retryAfter));return res.status(429).json({success:false,code:"AUTH_THROTTLED"});}
   if(a.status!==200||typeof a.release!=="function")return unavailable(res);
   lease=a;result=await work();
  }catch{result=undefined;}
  finally{if(lease)try{await lease.release();}catch{result=undefined;}}
  return result===undefined?unavailable(res):result;
 }
 async function begin(req,res){
  const b=session(req,res);if(!b)return;
  if(!exact(req.body,[]))return forbidden(res);
  const r=await admitted(req,res,b,async()=>{
   const challenge=generateSessionCredential(),challengeId=randomUUID();
   const row=await transaction(pool,"SELECT * FROM fmr_mfa.begin_step_up($1,$2,$3,$4)",[...b,challengeId,sha(Buffer.from(challenge,"ascii"))]);
   return row&&Buffer.isBuffer(row.credential_id)?{challenge,challengeId,credentialId:row.credential_id.toString("base64url")}:null;
  });
  if(r===null)return forbidden(res);
  if(!r||!r.challenge)return;
  return res.status(200).json({success:true,challengeId:r.challengeId,publicKey:{challenge:r.challenge,rpId,allowCredentials:[{id:r.credentialId,type:"public-key"}],userVerification:"required",timeout:120000}});
 }
 async function confirm(req,res){
  const b=session(req,res);if(!b)return;
  if(!exact(req.body,["challengeId","credentialId","clientDataJSON","authenticatorData","signature"])||typeof req.body.challengeId!=="string"||!VERSION.test(req.body.challengeId))return forbidden(res);
  const r=await admitted(req,res,b,async()=>{
   const row=await transaction(pool,"SELECT * FROM fmr_mfa.read_step_up($1,$2,$3)",[...b,req.body.challengeId]);
   const proof=row&&verifyAssertion(req.body,row,expectedOrigin,rpId);
   if(!proof)return {ok:false};
   const out=await transaction(pool,"SELECT fmr_mfa.confirm_step_up($1,$2,$3,$4,$5,$6,$7,$8) AS ok",[...b,req.body.challengeId,proof.challenge,proof.id,proof.keyDigest,proof.previous,proof.count]);
   return {ok:out?.ok===true};
  });
  if(!r||typeof r.ok!=="boolean")return;
  return r.ok?res.status(204).end():forbidden(res);
 }
 async function sensitive(req,res){
  const b=session(req,res);if(!b)return;
  if(!exact(req.body,[]))return forbidden(res);
  const r=await admitted(req,res,b,async()=>({ok:(await transaction(pool,"SELECT fmr_mfa.perform_sensitive($1,$2) AS ok",b))?.ok===true}));
  if(!r||typeof r.ok!=="boolean")return;
  return r.ok?res.status(204).end():forbidden(res);
 }
 return Object.freeze({begin,confirm,sensitive});
}
module.exports={createMfaPool,createStepUpHandlers,verifyAssertion};

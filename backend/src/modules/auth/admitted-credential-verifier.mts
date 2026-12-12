import {createRequire} from "node:module";
import {admissionIntegrationAllowed,createAdmission,trustedDirectSourceIp,type Admission} from "./shared-auth-admission.mts";
type IntegrationPool=Parameters<typeof createAdmission>[0]["pool"]&{on:(event:string,handler:()=>void)=>void;end:()=>Promise<void>};
const {Pool}=createRequire(import.meta.url)("pg") as {Pool:new(config:Record<string,unknown>)=>IntegrationPool};
type VerifyResult={status:number;body:unknown}|{user:unknown};
type Verify=(input:{email:string;password:string})=>Promise<VerifyResult>;
const denied=()=>({status:401,body:{success:false,code:"INVALID_CREDENTIALS",message:"Invalid email or password"}});
const invalid=()=>({status:400,body:{success:false,code:"INVALID_LOGIN_INPUT",message:"Invalid login credentials"}});
const unavailable=()=>({status:503,body:{success:false,code:"AUTH_UNAVAILABLE",message:"Authentication unavailable. Try again later."}});
const throttle=(retryAfter:number)=>({status:429,retryAfter,body:{success:false,code:"AUTH_THROTTLED",message:"Try again later."}});
// Existing shared authentication contract; never returns an authenticated
// identity to the browser. Callers must still enforce MFA/session issuance.
export function createAdmittedCredentialVerifier({acquire,verify}:{acquire:(i:{operation:"login";email:string;sourceIp:string})=>Promise<Admission>;verify:Verify}){
 if(typeof acquire!=="function"||typeof verify!=="function")throw Error("Explicit admission dependencies required");
 return async function verifyRequest(req:{socket?:{remoteAddress?:unknown};body?:unknown}):Promise<VerifyResult|ReturnType<typeof throttle>>{
  if(!admissionIntegrationAllowed(process.env))return unavailable();
  const body=req?.body;
  if(!body||typeof body!=="object"||Array.isArray(body))return invalid();
  const {email,password}=body as Record<string,unknown>;
  if(typeof email!=="string"||Buffer.byteLength(email,"utf8")>1024||typeof password!=="string"||!password||Buffer.byteLength(password,"utf8")>1024)return invalid();
  const normalized=email.replace(/^ +| +$/g,"");
  if(Buffer.byteLength(normalized,"utf8")>254||!/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(normalized))return invalid();
  const sourceIp=trustedDirectSourceIp(req);if(!sourceIp)return unavailable();
  let lease:Extract<Admission,{status:200}>|undefined,outcome:VerifyResult=unavailable();
  try{
   const admission=await acquire({operation:"login",email,sourceIp});
   if(admission.status===429)return Number.isInteger(admission.retryAfter)&&admission.retryAfter>=1&&admission.retryAfter<=300?throttle(admission.retryAfter):unavailable();
   if(admission.status!==200||typeof admission.release!=="function")return unavailable();
   lease=admission;
   const result=await verify({email,password});
   if("user" in result&&result.user)outcome=result;
   else if("status" in result&&result.status===400)outcome=invalid();
   else if("status" in result&&result.status===401)outcome=denied();
  }catch{outcome=unavailable();}
  finally{if(lease)try{await lease.release();}catch{outcome=unavailable();}}
  return outcome;
 };
}
export function createAdmissionIntegrationPool(env=process.env){
 if(!admissionIntegrationAllowed(env))throw Error("Admission integration requires isolated CI");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_auth_admission",password:"ci_only_auth_admission",ssl:false,max:4,connectionTimeoutMillis:1500,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Admission integration connection failed"));
 return pool;
}
export function createAdmissionIntegration(key:Buffer){
 const pool=createAdmissionIntegrationPool();
 return {pool,acquire:createAdmission({pool,key})};
}

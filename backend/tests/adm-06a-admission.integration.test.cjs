"use strict";
const {test,beforeEach,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes,randomUUID}=require("node:crypto");
const {Pool}=require("pg");
const express=require("express");
const bcrypt=require("bcryptjs");
const {createAdmission,canonicalSourceIp,trustedDirectSourceIp,admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
const {createAdmissionIntegration,createAdmittedCredentialVerifier}=require("../src/modules/auth/admitted-credential-verifier.mts");
const env=process.env;
assert.equal(admissionIntegrationAllowed(env),true);
const key=randomBytes(32),a=createAdmissionIntegration(key),b=createAdmissionIntegration(key);
const db=a.pool;
const config={host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:3000};
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
const users=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const email=i=>"synthetic-"+i+"@example.invalid";
const input=(i,sourceIp="192.0.2.1",operation="login")=>({email:email(i),sourceIp,operation});
const count=async table=>(await db.query("SELECT count(*)::int AS n FROM fmr_auth_admission."+table)).rows[0].n;
const consume=async(adapter,args)=>{const result=await adapter.acquire(args);assert.equal(result.status,200);await result.release();return result;};
beforeEach(async()=>{
 await db.query("DELETE FROM fmr_auth_admission.leases");
 await db.query("DELETE FROM fmr_auth_admission.buckets");
 await db.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
});
after(async()=>{await Promise.all([a.pool.end(),b.pool.end(),runtime.end(),users.end()]);});
test("ADM06A fixture is isolated, no existing runtime admission or credential access grants",async()=>{
 assert.equal((await db.query("SELECT current_database() AS db,session_user AS login")).rows[0].login,"fleet_master_auth_admission");
 await assert.rejects(runtime.query("SELECT * FROM fmr_auth_admission.buckets"),e=>e.code==="42501");
 await assert.rejects(runtime.query("INSERT INTO fmr_auth_admission.leases VALUES($1,now())",[randomUUID()]),e=>e.code==="42501");
 await assert.rejects(db.query("SELECT password FROM public.users"),e=>e.code==="42501");
 await assert.rejects(db.query("SELECT * FROM public.user_sessions"),e=>e.code==="42501");
 await assert.rejects(db.query("SET ROLE fleet_master_runtime"),e=>e.code==="42501");
 assert.throws(()=>createAdmission({pool:db,key:Buffer.alloc(31)}));
 assert.equal(admissionIntegrationAllowed({...env,NODE_ENV:"production"}),false);
 assert.equal(admissionIntegrationAllowed({...env,db_host:"remote.invalid"}),false);
 assert.equal(admissionIntegrationAllowed({...env,DATABASE_URL:"postgres://remote.invalid"}),false);
 assert.deepEqual(await createAdmission({pool:runtime,key})(input("role")),{status:503});
 assert.equal(await count("leases"),0);
 console.log("ADM06A_ADMISSION_PRIVILEGE_BOUNDARY_VERIFIED");
});
test("ADM06A independent replicas atomically bound concurrent admissions and charge both keys",async()=>{
 const attempts=await Promise.all(Array.from({length:12},(_,i)=>(i%2?a:b).acquire(input("race-"+i,"198.51.100."+(i+1)))));
 const admitted=attempts.filter(x=>x.status===200);
 assert.equal(admitted.length,4);assert.ok(attempts.filter(x=>x.status!==200).every(x=>x.status===503));
 assert.equal(await count("leases"),4);assert.equal(await count("buckets"),8);
 assert.deepEqual(await b.acquire(input("overflow","198.51.100.50")),{status:503});
 await Promise.all(admitted.map(x=>x.release()));
 await admitted[0].release();assert.equal(await count("leases"),0);
 await consume(b,input("next","198.51.100.50"));
 const rows=(await db.query("SELECT digest,attempts FROM fmr_auth_admission.buckets")).rows;
 assert.ok(rows.every(r=>/^[0-9a-f]{64}$/.test(r.digest)&&r.attempts===1));
 console.log("ADM06A_SHARED_CONCURRENCY_VERIFIED");
});
test("ADM06A account aliases and login/register share cooldown without extending denials",async()=>{
 for(let i=0;i<5;i++)await consume(i%2?a:b,{email:i%2?" SYNTHETIC-ALIAS@EXAMPLE.INVALID ":email("alias"),sourceIp:"192.0.2."+(i+1),operation:i%2?"register":"login"});
 const read=async()=>(await db.query("SELECT attempts,expires_at,blocked_until FROM fmr_auth_admission.buckets WHERE kind='account'")).rows[0];
 const first=await read();assert.equal(first.attempts,5);
 const denied=await b.acquire(input("alias","192.0.2.99"));assert.equal(denied.status,429);assert.ok(denied.retryAfter>=1&&denied.retryAfter<=2);
 assert.deepEqual(await read(),first);
 // Synthetic clock-boundary manipulation in disposable state only.
 await db.query("UPDATE fmr_auth_admission.buckets SET blocked_until=clock_timestamp()-interval '1 second' WHERE kind='account'");
 await consume(a,input("alias","192.0.2.99"));
 const second=await read();assert.equal(second.attempts,6);assert.equal(second.expires_at.getTime(),first.expires_at.getTime());
 assert.ok(second.blocked_until.getTime()-Date.now()>=2000&&second.blocked_until.getTime()-Date.now()<=5000);
 await db.query("UPDATE fmr_auth_admission.buckets SET blocked_until=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE kind='account'");
 await consume(b,input("alias","192.0.2.99"));
 assert.equal((await read()).attempts,1);
 assert.equal(await count("leases"),0);
 console.log("ADM06A_ACCOUNT_COOLDOWN_VERIFIED");
});
test("ADM06A IP spraying and mapped/IPv6 aliases are aggregated",async()=>{
 assert.equal(canonicalSourceIp("::ffff:192.0.2.7"),"192.0.2.7");
 assert.equal(canonicalSourceIp("0:0:0:0:0:FFFF:C000:0207"),"192.0.2.7");
 for(const bad of ["192.0.2.7, 198.51.100.1","fe80::1%eth0","127.1","[::1]"," 127.0.0.1",null])assert.equal(canonicalSourceIp(bad),null);
 assert.equal(trustedDirectSourceIp({socket:{remoteAddress:"192.0.2.7"},ip:"203.0.113.2",headers:{"x-forwarded-for":"203.0.113.2"}}),"192.0.2.7");
 for(let i=0;i<20;i++)await consume(i%2?a:b,input("spray-"+i,i%2?"::ffff:192.0.2.7":"192.0.2.7"));
 assert.equal((await b.acquire(input("spray-21","192.0.2.7"))).status,429);
 assert.equal((await db.query("SELECT attempts FROM fmr_auth_admission.buckets WHERE kind='ip'")).rows[0].attempts,20);
 for(let i=0;i<20;i++)await consume(i%2?a:b,input("v6-"+i,"2001:db8:abcd:1234::"+(i+1).toString(16)));
 assert.equal((await a.acquire(input("v6-new","2001:db8:abcd:1234::ffff"))).status,429);
 await consume(b,input("v6-other","2001:db8:abcd:1235::1"));
 console.log("ADM06A_IP_SPRAY_AND_ALIAS_VERIFIED");
});
test("ADM06A bounded storage fails closed; expired buckets are reclaimed",async()=>{
 await db.query("INSERT INTO fmr_auth_admission.buckets(kind,digest,attempts,expires_at,blocked_until) SELECT 'account',lpad(to_hex(n),64,'0'),1,clock_timestamp()+interval '5 minutes',clock_timestamp() FROM generate_series(1,2048) n");
 assert.deepEqual(await a.acquire(input("key-cap")),{status:503});
 assert.equal(await count("buckets"),2048);assert.equal(await count("leases"),0);
 await db.query("UPDATE fmr_auth_admission.buckets SET blocked_until=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second'");
 await consume(b,input("recovered"));assert.equal(await count("buckets"),2);
 console.log("ADM06A_BOUNDED_STORAGE_VERIFIED");
});
test("ADM06A lost commit acknowledgement, restart, mismatched key and lock timeout fail closed",async()=>{
 const lost={connect:async()=>{
  const c=await db.connect();return {query:async(sql,args)=>{
   const r=await c.query(sql,args);if(sql==="COMMIT")throw Error("Synthetic lost commit acknowledgement");return r;
  },release:destroy=>c.release(destroy)};
 }};
 assert.deepEqual(await createAdmission({pool:lost,key})(input("uncertain")),{status:503});
 assert.equal(await count("leases"),1);
 const restarted=createAdmission({pool:b.pool,key});
 const held=await Promise.all([1,2,3].map(i=>restarted(input("restart-"+i,"198.51.100."+i))));
 assert.ok(held.every(x=>x.status===200));
 assert.deepEqual(await restarted(input("overflow")),{status:503});
 await Promise.all(held.map(x=>x.release()));assert.equal(await count("leases"),1);
 const wrong=createAdmission({pool:b.pool,key:randomBytes(32)});
 assert.deepEqual(await wrong(input("wrong-key")),{status:503});assert.equal(await count("leases"),1);
 const blocker=await db.connect();
 try{
  await blocker.query("BEGIN");await blocker.query("SELECT * FROM fmr_auth_admission.guard FOR UPDATE");
  assert.deepEqual(await b.acquire(input("timeout")),{status:503});
 }finally{await blocker.query("ROLLBACK");blocker.release();}
 assert.equal(await count("leases"),1);
 console.log("ADM06A_UNCERTAIN_COMMIT_AND_FENCING_VERIFIED");
});
test("ADM06A real HTTP admission precedes actual credential work; uniform known/unknown denial",async()=>{
 const suffix=randomUUID(),known="known-"+suffix+"@example.invalid",unknown="unknown-"+suffix+"@example.invalid";
 const password="synthetic-password-"+suffix;
 const [{id}]=(await users.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES($1,$2,$3,'Driver','approved') RETURNING id",[known,await bcrypt.hash(password,10),suffix])).rows;
 const {verifyCredentials}=require("../src/modules/auth/auth.service.js");
 const credentialPool=require("../src/config/database.js");
 let calls=0,server;
 try{
  const verify=createAdmittedCredentialVerifier({acquire:a.acquire,verify:async args=>{calls++;assert.ok(await count("leases")>=1);return verifyCredentials(args);}});
  const app=express();app.set("trust proxy",true);app.use(express.json({limit:"4kb"}));
  app.post("/login",async(req,res)=>{
   res.set("Cache-Control","no-store");const result=await verify(req);
   if(result.status===429)res.set("Retry-After",String(result.retryAfter));
   if(result.user)return res.status(204).end();
   return res.status(result.status).json(result.body);
  });
  server=app.listen(0,"127.0.0.1");await new Promise((resolve,reject)=>{server.once("listening",resolve);server.once("error",reject);});
  const post=async(email,password,forwarded)=>fetch("http://127.0.0.1:"+server.address().port+"/login",{method:"POST",headers:{"Content-Type":"application/json","X-Forwarded-For":forwarded},body:JSON.stringify({email,password})});
  const knownResponse=await post(known,"incorrect","192.0.2.1"),unknownResponse=await post(unknown,"incorrect","198.51.100.2");
  assert.equal(knownResponse.status,401);assert.equal(unknownResponse.status,401);assert.deepEqual(await knownResponse.json(),await unknownResponse.json());
  assert.equal(calls,2);assert.equal(await count("leases"),0);
  assert.equal((await post(known,password,"203.0.113.3")).status,204);assert.equal(calls,3);
  assert.equal((await db.query("SELECT attempts FROM fmr_auth_admission.buckets WHERE kind='ip'")).rows[0].attempts,3);
  for(let i=0;i<3;i++)await consume(b,{operation:"register",email:known,sourceIp:"198.51.100.20"});
  const limited=await post(known,password,"203.0.113.4");assert.equal(limited.status,429);assert.ok(Number(limited.headers.get("retry-after"))>=1);assert.equal(calls,3);
  assert.equal((await post("invalid",password,"203.0.113.4")).status,400);assert.equal(calls,3);
  const broken=createAdmittedCredentialVerifier({acquire:async()=>{throw Error("Storage unavailable");},verify:async()=>{calls++;throw Error("Must not verify");}});
  assert.equal((await broken({body:{email:unknown,password},socket:{remoteAddress:"127.0.0.1"}})).status,503);assert.equal(calls,3);
  assert.equal(await count("leases"),0);
  console.log("ADM06A_REAL_HTTP_CREDENTIAL_ADMISSION_VERIFIED");
 }finally{if(server?.listening)await new Promise(resolve=>server.close(resolve));await users.query("DELETE FROM public.users WHERE id=$1",[id]);await credentialPool.end();}
});

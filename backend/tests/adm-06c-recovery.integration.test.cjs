"use strict";
const {test,before,beforeEach,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,randomBytes,createHash}=require("node:crypto");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
const env=process.env;
if(!admissionIntegrationAllowed(env)||env.RUN_ADM06C_INTEGRATION!=="1"||env.TEST_TENANT_RUNTIME_PASSWORD!=="ci_only_runtime_password")throw Error("Disposable recovery CI only");
env.TENANT_ONLY_MODE="true";
const {createAdmissionIntegration}=require("../src/modules/auth/admitted-credential-verifier.mts");
const {createRecoveryPool,createRecoveryHandlers,createPasswordPolicy,hashResetPassword,verifyRecoveryPassword}=require("../src/modules/auth/password-recovery.cjs");
const {issueOpaqueSession,readOpaqueSession}=require("../src/modules/auth/opaque-session.repository.js");
const config={host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:5000};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
const probe=new Pool({...config,user:"fleet_master_recovery_probe",password:"ci_only_recovery_probe"});
const recovery=createRecoveryPool(),admission=createAdmissionIntegration(randomBytes(32));
const policy=createPasswordPolicy(new Set(["Common password 12345","Password password password"]));
const tag=randomUUID(),email=tag+"@example.invalid",otherEmail="other-"+email;
const origin="https://recovery.example.invalid";
const oldPassword="Synthetic old password "+tag,newPassword="Synthetic replacement "+tag;
let user,other,A,B,memberA,memberB,hash,verified=false,deliveries=[];
const rows=async(q,p=[])=>(await owner.query(q,p)).rows;
const tokenRow=async id=>(await probe.query("SELECT * FROM fmr_recovery.reset_token WHERE user_id=$1",[id])).rows[0];
const digest=token=>createHash("sha256").update("fmr:password-reset:v1\0","ascii").update(token,"ascii").digest();
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db:"fleet_master_assignment_test",login:"fleet_master_ci"});
 assert.equal((await runtime.query("SELECT session_user AS login")).rows[0].login,"fleet_master_runtime");
 assert.equal((await probe.query("SELECT session_user AS login")).rows[0].login,"fleet_master_recovery_probe");
 verified=true;
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");
 await admission.pool.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
 hash=await bcrypt.hash(oldPassword,10);
 const account=async e=>(await rows("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[e,hash]))[0].id;
 user=await account(email);other=await account(otherEmail);
 const org=async s=>(await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('Recovery fixture',$1,'active') RETURNING organization_id",[tag+"-"+s]))[0].organization_id;
 A=await org("a");B=await org("b");
 const member=async(o,id)=>(await rows("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'Driver','approved',$3) RETURNING membership_id",[o,id,randomUUID()]))[0].membership_id;
 memberA=await member(A,user);memberB=await member(B,user);await member(B,other);
});
beforeEach(async()=>{
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");
 await probe.query("DELETE FROM fmr_recovery.reset_token WHERE user_id=ANY($1::int[])",[[user,other]]);
 await owner.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[[user,other]]);
 await owner.query("UPDATE public.users SET password=$2,status='approved' WHERE id=ANY($1::int[])",[[user,other],hash]);
 deliveries=[];
});
after(async()=>{
 try{
  if(verified){
   const ids=[user,other].filter(Number.isInteger);
   if(ids.length){
    await probe.query("DELETE FROM fmr_recovery.reset_token WHERE user_id=ANY($1::int[])",[ids]);
    await owner.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[ids]);
    await owner.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[ids]);
    await owner.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[ids]);
   }
   for(const o of [A,B])if(o)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[o]);
  }
 }finally{await Promise.all([owner.end(),runtime.end(),probe.end(),recovery.end(),admission.pool.end()]);}
});
const handlers=(overrides={})=>createRecoveryHandlers({pool:recovery,acquire:admission.acquire,expectedOrigin:origin,policy,deliverSynthetic:async value=>{deliveries.push(value);},...overrides});
async function invoke(handler,body,patch={}){
 const headers={origin,"x-fmr-request":"1",...patch.headers};
 const req={secure:true,method:"POST",body,socket:{remoteAddress:"127.0.0.1"},...patch,headers,rawHeaders:Object.entries(headers).flat()};
 const result={headers:{},status:null,body:null};
 const res={set(k,v){result.headers[k.toLowerCase()]=v;return this;},status(s){result.status=s;return this;},json(b){result.body=b;return this;},end(){return this;}};
 await handler(req,res);return result;
}
async function request(e=email,h=handlers(),patch={}){return invoke(h.request,{email:e},patch);}
async function consume(token,newPass=newPassword,h=handlers(),patch={}){return invoke(h.consume,{token,newPassword:newPass},patch);}
async function getToken(e=email,h=handlers()){
 const r=await request(e,h);assert.equal(r.status,202);
 const delivered=deliveries.at(-1);assert.ok(delivered);assert.equal(delivered.email,e);
 assert.equal(Buffer.from(delivered.token,"base64url").length,32);return delivered.token;
}
const passwordOf=async id=>(await rows("SELECT password FROM public.users WHERE id=$1",[id]))[0].password;
const issue=async(id=user,org=A,passwordHash=hash)=>issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:id,verifiedPasswordHash:passwordHash,organizationId:org});
const read=async s=>readOpaqueSession(runtime,{mode:"tenant",credential:s.credential});
const legacy=async(id,org,membership)=>{const sid=randomUUID();await owner.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '1 hour')",[sid,id,org,membership]);return sid;};
test("ADM06C restricted execute-only recovery and synthetic probe boundaries",async()=>{
 for(const sql of ["SELECT password FROM public.users","SELECT * FROM public.user_sessions","SELECT * FROM fmr_recovery.reset_token","UPDATE public.users SET password='denied'","DELETE FROM fmr_recovery.reset_token","UPDATE public.user_sessions SET revoked_at=now()","SET ROLE fleet_master_recovery_owner"]){
  await assert.rejects(recovery.query(sql),e=>e.code==="42501");
 }
 await assert.rejects(runtime.query("SELECT fmr_recovery.issue($1,$2)",[email,randomBytes(32)]),e=>e.code==="42501");
 await assert.rejects(runtime.query("UPDATE public.users SET password='denied' WHERE id=$1",[user]),e=>e.code==="42501");
 await assert.rejects(probe.query("SELECT fmr_recovery.consume($1,$2)",[randomBytes(32),"invalid"]),e=>e.code==="42501");
 await assert.rejects(probe.query("UPDATE fmr_recovery.reset_token SET token_digest=$1",[randomBytes(32)]),e=>e.code==="42501");
 console.log("ADM06C_RECOVERY_PRIVILEGE_BOUNDARY_VERIFIED");
});
test("ADM06C generic requests, digest-only persistence, 30-minute lifetime and provenance",async()=>{
 const h=handlers();
 for(const patch of [{secure:false},{headers:{origin:"https://foreign.invalid"}},{headers:{authorization:"Bearer synthetic"}},{headers:{"x-fmr-request":"0"}}]){
  assert.equal((await request(email,h,patch)).status,403);
 }
 assert.equal(await tokenRow(user),undefined);assert.equal(deliveries.length,0);
 const known=await request(email,h),unknown=await request("unknown-"+email,h);
 assert.equal(known.status,202);assert.deepEqual(known,unknown);assert.equal(deliveries.length,1);
 const token=deliveries[0].token,r=await tokenRow(user);
 assert.equal(r.expires_at-r.created_at,1800000);assert.equal(r.consumed_at,null);assert.ok(r.token_digest.equals(digest(token)));
 assert.ok(!JSON.stringify(known).includes(token));assert.ok(!JSON.stringify(r).includes(token));
 assert.equal(await tokenRow(other),undefined);
 assert.equal((await consume(r.token_digest.toString("base64url"))).status,400);
 assert.equal(await passwordOf(user),hash);
 console.log("ADM06C_GENERIC_DIGEST_EXPIRY_VERIFIED");
});
test("ADM06C Unicode Argon2id candidate, explicit blocklist and legacy no-truncation boundary",async()=>{
 const unicode="🚙".repeat(64)+"-recovery";
 assert.equal(policy(unicode),true);assert.equal(policy("too short"),false);assert.equal(policy("COMMON PASSWORD 12345"),false);assert.equal(policy("a".repeat(15)+"\ud800"),false);
 const h1=await hashResetPassword(unicode,policy),h2=await hashResetPassword(unicode,policy);
 assert.notEqual(h1,h2);assert.equal(await verifyRecoveryPassword(unicode,h1),true);assert.equal(await verifyRecoveryPassword(unicode+"x",h1),false);
 assert.equal(await verifyRecoveryPassword(oldPassword,hash),true);assert.equal(await verifyRecoveryPassword(oldPassword+"x".repeat(80),hash),false);
 const token=await getToken();
 assert.equal((await consume(token,"Common password 12345")).status,400);assert.equal((await tokenRow(user)).consumed_at,null);
 assert.equal((await consume(token,unicode)).status,204);assert.equal(await verifyRecoveryPassword(unicode,await passwordOf(user)),true);
 console.log("ADM06C_PASSWORD_POLICY_HASH_VERIFIED");
});
test("ADM06C atomic replacement and global account session revocation across two memberships",async()=>{
 const a=await issue(),b=await issue(user,B),unrelated=await issue(other,B);
 assert.ok(a&&b&&unrelated);
 const oldLegacy=await legacy(user,A,memberA);
 const token=await getToken();
 assert.equal((await consume(token)).status,204);
 const current=await passwordOf(user);
 assert.equal(await verifyRecoveryPassword(newPassword,current),true);assert.equal(await verifyRecoveryPassword(oldPassword,current),false);
 assert.equal(await read(a),null);assert.equal(await read(b),null);assert.ok(await read(unrelated));
 const revoked=await rows("SELECT id,revocation_reason,revoked_at FROM public.user_sessions WHERE user_id=$1",[user]);
 assert.equal(revoked.length,3);assert.ok(revoked.every(r=>r.revocation_reason==="password_reset"&&r.revoked_at));assert.ok(revoked.some(r=>r.id===oldLegacy));
 assert.equal(await passwordOf(other),hash);assert.ok((await tokenRow(user)).consumed_at);
 assert.equal(await issue(user,A,hash),null);
 assert.ok(await issue(user,A,current));
 assert.equal((await consume(token,newPassword+"x")).status,400);assert.equal(await passwordOf(user),current);
 console.log("ADM06C_GLOBAL_SESSION_REVOCATION_VERIFIED");
});
test("ADM06C supersession, expired token, changed credentials and membership isolation",async()=>{
 const old=await getToken(),replacement=await getToken();
 assert.notEqual(old,replacement);assert.equal((await consume(old)).status,400);
 await probe.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE fmr_recovery.reset_token SET created_at=t.n-interval '30 minutes 1 second',expires_at=t.n-interval '1 second' FROM t WHERE user_id=$1",[user]);
 assert.equal((await consume(replacement)).status,400);
 const fresh=await getToken();await owner.query("UPDATE public.users SET password=$2 WHERE id=$1",[user,await bcrypt.hash("changed synthetic password",10)]);
 const changed=await passwordOf(user);assert.equal((await consume(fresh)).status,400);assert.equal(await passwordOf(user),changed);
 const latest=await getToken();
 await owner.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[user]);
 try{assert.equal((await consume(latest)).status,400);assert.equal(await passwordOf(user),changed);}finally{await owner.query("UPDATE public.users SET status='approved' WHERE id=$1",[user]);}
 console.log("ADM06C_STALE_TOKEN_DENIAL_VERIFIED");
});
test("ADM06C concurrent consumption permits exactly one password replacement",async()=>{
 const token=await getToken(),a=await issue(),b=await issue(user,B);
 const results=await Promise.all([consume(token,newPassword),consume(token,newPassword+" alternate")]);
 assert.deepEqual(results.map(r=>r.status).sort(),[204,400]);
 const saved=await passwordOf(user);
 assert.equal(await verifyRecoveryPassword(results[0].status===204?newPassword:newPassword+" alternate",saved),true);
 assert.equal(await read(a),null);assert.equal(await read(b),null);assert.ok((await tokenRow(user)).consumed_at);
 console.log("ADM06C_CONCURRENT_SINGLE_USE_VERIFIED");
});
test("ADM06C rollback and uncertain commit never publish success or replay",async()=>{
 const token=await getToken(),a=await issue();
 const wrap=afterCommit=>({async connect(){const c=await recovery.connect();return {async query(sql,params){
  if(sql==="COMMIT"){if(afterCommit)await c.query(sql,params);throw Error("synthetic commit transport fault");}
  return c.query(sql,params);
 },release(destroy){c.release(destroy);}};}});
 const failed=await consume(token,newPassword,handlers({pool:wrap(false)}));
 assert.equal(failed.status,503);assert.equal(await passwordOf(user),hash);assert.ok(await read(a));assert.equal((await tokenRow(user)).consumed_at,null);
 const ambiguous=await consume(token,newPassword,handlers({pool:wrap(true)}));
 assert.equal(ambiguous.status,503);assert.equal(await verifyRecoveryPassword(newPassword,await passwordOf(user)),true);assert.equal(await read(a),null);assert.ok((await tokenRow(user)).consumed_at);
 assert.equal((await consume(token)).status,400);
 console.log("ADM06C_ROLLBACK_UNCERTAIN_COMMIT_VERIFIED");
});
test("ADM06C shared account throttle and synthetic delivery failure do not expose secrets",async()=>{
 const h=handlers();for(let i=0;i<5;i++)assert.equal((await request(email,h)).status,202);
 const limited=await request(email,h);assert.equal(limited.status,429);assert.ok(Number(limited.headers["retry-after"])>=1);
 assert.equal(deliveries.length,5);
 const denied=await admission.acquire({operation:"login",email,sourceIp:"127.0.0.1"});assert.equal(denied.status,429);
 const errorSink=handlers({deliverSynthetic:async()=>{throw Error("synthetic delivery failure");}});
 const unknown=await request("unknown-"+otherEmail,errorSink),known=await request(otherEmail,errorSink);assert.deepEqual(known,unknown);assert.equal(known.status,202);
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 console.log("ADM06C_SHARED_ADMISSION_DELIVERY_VERIFIED");
});

test("ADM06C actual loopback TLS recovery HTTP and committed database outcome", {timeout:30000},async()=>{
 const express=require("express"),https=require("node:https"),http=require("node:http");
 const {mkdtempSync,readFileSync,rmSync}=require("node:fs");
 const {tmpdir}=require("node:os"),{join}=require("node:path"),{execFileSync}=require("node:child_process");
 const dir=mkdtempSync(join(tmpdir(),"fmr-reset-"));
 let secure,plain,app;
 const listen=async s=>{await new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",ok);});return s.address().port;};
 const close=async s=>{if(s?.listening)await new Promise(ok=>s.close(ok));};
 try{
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1"],{stdio:"ignore"});
  const cert=readFileSync(certPath);
  secure=https.createServer({key:readFileSync(keyPath),cert},(req,res)=>app(req,res));
  const tlsOrigin="https://127.0.0.1:"+await listen(secure);
  const h=handlers({expectedOrigin:tlsOrigin});
  app=express();app.disable("x-powered-by");app.set("trust proxy",false);app.use(express.json({limit:"4kb"}));
  app.post("/recovery/request",h.request);app.post("/recovery/consume",h.consume);
  plain=http.createServer(app);const plainOrigin="http://127.0.0.1:"+await listen(plain);
  function post(path,body,{base=tlsOrigin,headers={}}={}){
   return new Promise((ok,fail)=>{
    const payload=JSON.stringify(body);
    const options={method:"POST",headers:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload),Origin:tlsOrigin,"X-FMR-Request":"1",...headers},agent:false,timeout:10000};
    const req=(base.startsWith("https:")?https:http).request(base+path,{...options,...(base.startsWith("https:")?{ca:cert,rejectUnauthorized:true}:{})},res=>{
     let raw="";res.on("data",v=>raw+=v);res.on("end",()=>ok({status:res.statusCode,body:raw?JSON.parse(raw):null,headers:res.headers}));
    });req.on("error",fail);req.on("timeout",()=>req.destroy(Error("TLS recovery timeout")));req.end(payload);
   });
  }
  assert.equal((await post("/recovery/request",{email},{base:plainOrigin,headers:{"X-Forwarded-Proto":"https"}})).status,403);
  assert.equal((await post("/recovery/request",{email},{headers:{Origin:"https://foreign.invalid"}})).status,403);
  assert.equal(await tokenRow(user),undefined);
  const a=await issue(),r=await post("/recovery/request",{email}),unknown=await post("/recovery/request",{email:"unknown-"+email});
  assert.equal(r.status,202);assert.equal(unknown.status,202);assert.deepEqual(r.body,unknown.body);
  assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.headers["set-cookie"],undefined);
  const token=deliveries[0].token;assert.ok(!JSON.stringify(r.body).includes(token));
  const reset=await post("/recovery/consume",{token,newPassword});assert.equal(reset.status,204);
  assert.equal(reset.headers["set-cookie"],undefined);assert.equal(await read(a),null);
  assert.equal(await verifyRecoveryPassword(newPassword,await passwordOf(user)),true);
  assert.equal((await post("/recovery/consume",{token,newPassword})).status,400);
  console.log("ADM06C_REAL_TLS_RECOVERY_VERIFIED");
 }finally{await Promise.all([close(secure),close(plain)]);rmSync(dir,{recursive:true,force:true});}
});

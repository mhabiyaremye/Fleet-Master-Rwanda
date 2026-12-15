"use strict";
const {test,before,beforeEach,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,randomBytes,createHash,generateKeyPairSync,sign}=require("node:crypto");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
const env=process.env;
if(!admissionIntegrationAllowed(env)||env.RUN_ADM06D1_INTEGRATION!=="1"||env.TEST_TENANT_RUNTIME_PASSWORD!=="ci_only_runtime_password")throw Error("Disposable MFA CI only");
env.TENANT_ONLY_MODE="true";
const {createAdmissionIntegration}=require("../src/modules/auth/admitted-credential-verifier.mts");
const {createMfaPool,createStepUpHandlers}=require("../src/modules/auth/step-up-integration.cjs");
const {issueOpaqueSession,revokeOpaqueSession,readOpaqueSession}=require("../src/modules/auth/opaque-session.repository.js");
const {deriveCsrfToken}=require("../src/modules/auth/session-csrf.js");
const config={host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:5000};
const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
const probe=new Pool({...config,user:"fleet_master_mfa_probe",password:"ci_only_mfa_probe"});
const mfa=createMfaPool(),admission=createAdmissionIntegration(randomBytes(32)),csrfKey=randomBytes(32);
const tag=randomUUID(),origin="https://localhost:9443",email=tag+"@example.invalid";
const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),foreignKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const publicKey=key.publicKey.export({type:"spki",format:"der"}),credentialId=randomBytes(32);
const sha=v=>createHash("sha256").update(v).digest();
let user,other,A,B,memberA,memberB,hash,verified=false,a,b,driver,otherSession;
const rows=async(q,p=[])=>(await owner.query(q,p)).rows;
const events=async()=> (await probe.query("SELECT * FROM fmr_mfa.sensitive_event WHERE user_id=ANY($1::int[]) ORDER BY recorded_at",[[user,other]])).rows;
const state=async s=>(await probe.query("SELECT * FROM fmr_mfa.step_up WHERE sid=$1",[s.session.sid])).rows[0];
const currentCount=async()=>Number((await probe.query("SELECT sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0].sign_count);
const issue=async(id,org)=>issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:id,verifiedPasswordHash:hash,organizationId:org});
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db:"fleet_master_assignment_test",login:"fleet_master_ci"});
 assert.equal((await probe.query("SELECT session_user AS login")).rows[0].login,"fleet_master_mfa_probe");verified=true;
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");await admission.pool.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
 hash=await bcrypt.hash("synthetic-"+tag,10);
 const account=async e=>(await rows("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[e,hash]))[0].id;
 user=await account(email);other=await account("other-"+email);
 const org=async s=>(await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('MFA fixture',$1,'active') RETURNING organization_id",[tag+"-"+s]))[0].organization_id;
 A=await org("a");B=await org("b");
 const member=async(o,u,r)=>(await rows("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,$3,'approved',$4) RETURNING membership_id",[o,u,r,randomUUID()]))[0].membership_id;
 memberA=await member(A,user,"admin");memberB=await member(B,user,"Fleet Manager");await member(A,other,"Driver");await member(B,other,"Finance Manager");
});
async function clearFixture(){
 await probe.query("DELETE FROM fmr_mfa.sensitive_event WHERE user_id=ANY($1::int[])",[[user,other]]);
 await probe.query("DELETE FROM fmr_mfa.step_up WHERE user_id=ANY($1::int[])",[[user,other]]);
 await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=ANY($1::int[])",[[user,other]]);
 await owner.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[[user,other]]);
}
beforeEach(async()=>{
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");
 await clearFixture();
 await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key) VALUES($1,$2,$3)",[user,credentialId,publicKey]);
 await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key) VALUES($1,$2,$3)",[other,randomBytes(32),foreignKey.publicKey.export({type:"spki",format:"der"})]);
 a=await issue(user,A);b=await issue(user,B);driver=await issue(other,A);otherSession=await issue(other,B);
 assert.ok(a&&b&&driver&&otherSession);
});
after(async()=>{
 try{
  if(verified&&Number.isInteger(user)&&Number.isInteger(other)){
   await clearFixture();await owner.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[[user,other]]);
   await owner.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[[user,other]]);
   for(const o of [A,B])if(o)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[o]);
  }
 }finally{await Promise.all([owner.end(),runtime.end(),probe.end(),mfa.end(),admission.pool.end()]);}
});
const handlers=(overrides={})=>createStepUpHandlers({pool:mfa,expectedOrigin:origin,csrfKey,acquire:admission.acquire,...overrides});
function headers(s,o=origin){return {origin:o,"x-fmr-request":"1",cookie:"__Host-fmr_session="+s.credential,"x-fmr-session-version":s.session.sessionVersion,"x-fmr-csrf":deriveCsrfToken(s.credential,csrfKey)};}
async function invoke(kind,s,body={},patch={},h=handlers()){
 const hs={...headers(s),...patch.headers};const req={secure:true,method:"POST",body,socket:{remoteAddress:"127.0.0.1"},...patch,headers:hs,rawHeaders:Object.entries(hs).flat()};
 const out={status:null,body:null,headers:{}};
 const res={set(k,v){out.headers[k.toLowerCase()]=v;return this;},status(n){out.status=n;return this;},json(b){out.body=b;return this;},end(){return this;}};
 await h[kind](req,res);return out;
}
async function begin(s=a){const r=await invoke("begin",s);assert.equal(r.status,200);return r.body;}
function assertion(c,{count=1,flags=5,rp="localhost",o=origin,challenge=c.publicKey.challenge,privateKey=key.privateKey,id=credentialId,crossOrigin=false,type="webauthn.get"}={}){
 const data=Buffer.from(JSON.stringify({type,challenge,origin:o,crossOrigin}));
 const auth=Buffer.alloc(37);sha(rp).copy(auth);auth[32]=flags;auth.writeUInt32BE(count,33);
 return {challengeId:c.challengeId,credentialId:id.toString("base64url"),clientDataJSON:data.toString("base64url"),authenticatorData:auth.toString("base64url"),signature:sign("sha256",Buffer.concat([auth,sha(data)]),privateKey).toString("base64url")};
}
test("ADM06D1 isolated execute-only role and probe grants",async()=>{
 for(const sql of ["SELECT * FROM fmr_mfa.credential","SELECT * FROM fmr_mfa.step_up","SELECT * FROM fmr_mfa.sensitive_event","SELECT password FROM public.users","UPDATE public.user_sessions SET last_activity_at=now()","DELETE FROM fmr_mfa.sensitive_event","SET ROLE fleet_master_mfa_owner","SELECT * FROM fmr_mfa.live_context(NULL,NULL)"]){
  await assert.rejects(mfa.query(sql),e=>e.code==="42501");
 }
 await assert.rejects(runtime.query("SELECT fmr_mfa.perform_sensitive(NULL,NULL)"),e=>e.code==="42501");
 await assert.rejects(probe.query("SELECT fmr_mfa.perform_sensitive(NULL,NULL)"),e=>e.code==="42501");
 await assert.rejects(probe.query("UPDATE fmr_mfa.credential SET sign_count=99"),e=>e.code==="42501");
 console.log("ADM06D1_PRIVILEGE_BOUNDARY_VERIFIED");
});
test("ADM06D1 challenge digest, role and provenance",async()=>{
 assert.equal((await invoke("begin",driver)).status,403);
 for(const patch of [{secure:false},{headers:{origin:"https://foreign.invalid"}},{headers:{"x-fmr-csrf":"bad"}},{headers:{authorization:"Bearer synthetic"}},{headers:{"x-forwarded-proto":"https"}}]){
  assert.equal((await invoke("begin",a,{},patch)).status,403);
 }
 assert.equal(await state(a),undefined);
 const c=await begin();const g=await state(a);
 assert.equal(Buffer.from(c.publicKey.challenge,"base64url").length,32);assert.ok(g.challenge_digest.equals(sha(Buffer.from(c.publicKey.challenge,"ascii"))));
 assert.equal(g.expires_at-g.created_at,120000);assert.equal(g.role,"admin");assert.equal(g.organization_id,A);assert.equal(g.membership_id,memberA);
 assert.equal(c.publicKey.userVerification,"required");assert.equal(c.publicKey.rpId,"localhost");
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await events()).length,0);
 console.log("ADM06D1_CHALLENGE_PROVENANCE_VERIFIED");
});
test("ADM06D1 invalid signatures, RP ID, origin and user verification denied",async()=>{
 const c=await begin();
 for(const variant of [{privateKey:foreignKey.privateKey},{rp:"wrong.invalid"},{o:"https://foreign.invalid"},{flags:1}]){
  assert.equal((await invoke("confirm",a,assertion(c,variant))).status,403);
 }
 assert.equal(await currentCount(),0);assert.equal((await state(a)).confirmed_at,null);assert.equal((await events()).length,0);
 console.log("ADM06D1_ASSERTION_CRYPTO_BOUNDARY_VERIFIED");
});
test("ADM06D1 valid proof commits exactly one scoped sensitive mutation",async()=>{
 const c=await begin();
 assert.equal((await invoke("confirm",a,assertion(c))).status,204);
 assert.equal(await currentCount(),1);assert.ok((await state(a)).confirmed_at);
 assert.equal((await invoke("sensitive",b)).status,403);assert.equal((await invoke("sensitive",otherSession)).status,403);
 const results=await Promise.all([invoke("sensitive",a),invoke("sensitive",a)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[204,403]);const e=await events();
 assert.equal(e.length,1);assert.equal(e[0].organization_id,A);assert.equal(e[0].membership_id,memberA);assert.equal(e[0].user_id,user);assert.ok((await state(a)).used_at);
 console.log("ADM06D1_SINGLE_USE_SCOPED_EFFECT_VERIFIED");
});
test("ADM06D1 expired and superseded challenges, cross-session proof denied",async()=>{
 const old=await begin(),fresh=await begin();
 assert.notEqual(old.challengeId,fresh.challengeId);
 assert.equal((await invoke("confirm",a,assertion(old))).status,403);
 assert.equal((await invoke("confirm",b,assertion(fresh))).status,403);
 await probe.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE fmr_mfa.step_up SET created_at=t.n-interval '2 minutes 1 second',expires_at=t.n-interval '1 second' FROM t WHERE sid=$1",[a.session.sid]);
 assert.equal((await invoke("confirm",a,assertion(fresh))).status,403);assert.equal(await currentCount(),0);
 console.log("ADM06D1_STALE_CHALLENGE_ISOLATION_VERIFIED");
});
test("ADM06D1 five-minute step-up expiry and unchanged session activity",async()=>{
 const c=await begin();assert.equal((await invoke("confirm",a,assertion(c))).status,204);
 await probe.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE fmr_mfa.step_up SET created_at=t.n-interval '6 minutes',expires_at=t.n-interval '4 minutes',confirmed_at=t.n-interval '5 minutes 1 second' FROM t WHERE sid=$1",[a.session.sid]);
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await events()).length,0);
 const session=await readOpaqueSession(runtime,{mode:"tenant",credential:a.credential});
 assert.equal(session.lastActivityAt,a.session.lastActivityAt);assert.equal(session.expiresAt,a.session.expiresAt);
 console.log("ADM06D1_STEP_UP_EXPIRY_VERIFIED");
});
test("ADM06D1 live role, credential and session revocation invalidate proof",async()=>{
 const c=await begin();assert.equal((await invoke("confirm",a,assertion(c))).status,204);
 await owner.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[memberA]);
 try{assert.equal((await invoke("sensitive",a)).status,403);}finally{await owner.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[memberA]);}
 await probe.query("UPDATE fmr_mfa.credential SET disabled=true WHERE user_id=$1",[user]);
 assert.equal((await invoke("sensitive",a)).status,403);
 await probe.query("UPDATE fmr_mfa.credential SET disabled=false WHERE user_id=$1",[user]);
 assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion}),true);
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await events()).length,0);
 console.log("ADM06D1_LIVE_AUTHORITY_VERIFIED");
});
test("ADM06D1 concurrent assertion replay and monotonic counter",async()=>{
 const c=await begin(),signed=assertion(c);
 const r=await Promise.all([invoke("confirm",a,signed),invoke("confirm",a,signed)]);
 assert.deepEqual(r.map(x=>x.status).sort(),[204,403]);assert.equal(await currentCount(),1);
 const another=await begin(b);assert.equal((await invoke("confirm",b,assertion(another,{count:1}))).status,403);
 assert.equal((await invoke("confirm",b,assertion(another,{count:2}))).status,204);assert.equal(await currentCount(),2);
 console.log("ADM06D1_REPLAY_COUNTER_VERIFIED");
});
test("ADM06D1 rollback and uncertain sensitive effect commit",async()=>{
 const c=await begin();assert.equal((await invoke("confirm",a,assertion(c))).status,204);
 const wrap=afterCommit=>({async connect(){const client=await mfa.connect();return {async query(sql,params){
  if(sql==="COMMIT"){if(afterCommit)await client.query(sql,params);throw Error("synthetic transport loss");}
  return client.query(sql,params);
 },release(destroy){client.release(destroy);}};}});
 assert.equal((await invoke("sensitive",a,{}, {},handlers({pool:wrap(false)}))).status,503);assert.equal((await events()).length,0);assert.equal((await state(a)).used_at,null);
 assert.equal((await invoke("sensitive",a,{}, {},handlers({pool:wrap(true)}))).status,503);assert.equal((await events()).length,1);assert.ok((await state(a)).used_at);
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await events()).length,1);
 console.log("ADM06D1_UNCERTAIN_EFFECT_VERIFIED");
});

test("ADM06D1 actual Chromium WebAuthn with synthetic credential and HTTPS effect", {timeout:120000},async()=>{
 const express=require("express"),https=require("node:https");
 const {mkdtempSync,readFileSync,rmSync}=require("node:fs");
 const {tmpdir}=require("node:os"),{join,resolve}=require("node:path");
 const {execFileSync,spawn}=require("node:child_process"),{X509Certificate}=require("node:crypto");
 const dir=mkdtempSync(join(tmpdir(),"fmr-mfa-"));let server,app;
 try{
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],{stdio:"ignore"});
  const cert=readFileSync(certPath);
  const pin=sha(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).toString("base64");
  server=https.createServer({key:readFileSync(keyPath),cert},(req,res)=>app(req,res));
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const tlsOrigin="https://localhost:"+server.address().port;
  const h=handlers({expectedOrigin:tlsOrigin});
  app=express();app.disable("x-powered-by");app.set("trust proxy",false);app.use(express.json({limit:"8kb",inflate:false}));
  app.get("/",(_req,res)=>res.type("html").send('<!doctype html><title>Disposable MFA</title>'));
  app.post("/mfa/begin",h.begin);app.post("/mfa/confirm",h.confirm);app.post("/mfa/sensitive",h.sensitive);
  const fixture={origin:tlsOrigin,pin,credentialId:credentialId.toString("base64"),privateKey:key.privateKey.export({type:"pkcs8",format:"der"}).toString("base64"),sessionCredential:a.credential,version:a.session.sessionVersion,csrf:deriveCsrfToken(a.credential,csrfKey)};
  const script=resolve(__dirname,"../../frontend/tests/browser/step_up_workflow.py");
  await new Promise((ok,fail)=>{
   const child=spawn("python3",[script],{env:{...process.env,FMR_STEP_UP_BROWSER_FIXTURE:JSON.stringify(fixture)},stdio:["ignore","pipe","pipe"]});
   let out="",err="";
   child.stdout.on("data",v=>{out+=v});child.stderr.on("data",v=>{err+=v});
   const timer=setTimeout(()=>{child.kill("SIGKILL");fail(Error("MFA browser timeout"));},100000);
   child.once("error",e=>{clearTimeout(timer);fail(e);});
   child.once("close",code=>{clearTimeout(timer);if(code===0&&out.includes("ADM06D1_CHROMIUM_WEBAUTHN_PASSED"))ok();else fail(Error("MFA browser acceptance failed: "+err.slice(-1800)));});
  });
  assert.equal(await currentCount(),1);const e=await events();assert.equal(e.length,1);assert.equal(e[0].organization_id,A);assert.equal(e[0].user_id,user);assert.ok((await state(a)).used_at);
  console.log("ADM06D1_CHROMIUM_WEBAUTHN_VERIFIED");
 }finally{if(server?.listening)await new Promise(ok=>server.close(ok));rmSync(dir,{recursive:true,force:true});}
});

test("ADM06D1 Finance Manager proof and exact session version binding",async()=>{
 const c=await begin(otherSession);
 const signed=assertion(c,{id:Buffer.from(c.publicKey.allowCredentials[0].id,"base64url"),privateKey:foreignKey.privateKey});
 assert.equal((await invoke("confirm",otherSession,signed,{headers:{"x-fmr-session-version":randomUUID()}})).status,403);
 assert.equal((await invoke("confirm",otherSession,signed)).status,204);
 assert.equal((await invoke("sensitive",otherSession)).status,204);
 const e=await events();assert.equal(e.length,1);assert.equal(e[0].role,"Finance Manager");assert.equal(e[0].organization_id,B);assert.equal(e[0].user_id,other);
 console.log("ADM06D1_FINANCE_VERSION_BINDING_VERIFIED");
});
test("ADM06D1 expired session and bounded admission prevent proof creation",async()=>{
 await owner.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '10 minutes 1 second' FROM t WHERE id=$1",[a.session.sid]);
 assert.equal((await invoke("begin",a)).status,403);assert.equal(await state(a),undefined);
 for(let i=0;i<5;i++)assert.equal((await invoke("begin",b)).status,200);
 const saved=await state(b),limited=await invoke("begin",b);
 assert.equal(limited.status,429);assert.ok(Number(limited.headers["retry-after"])>=1);assert.equal((await state(b)).challenge_id,saved.challenge_id);
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 console.log("ADM06D1_SESSION_EXPIRY_ADMISSION_VERIFIED");
});

 // ADM-06D.2A additions: original twelve D.1 tests retained unmodified.
const generation=async(scope,id)=>BigInt((await probe.query("SELECT generation FROM fmr_mfa.security_generation WHERE scope=$1 AND subject_id=$2",[scope,id])).rows[0]?.generation??0);
async function confirmProof(s=a,count=1){
 const c=await begin(s);assert.equal((await invoke("confirm",s,assertion(c,{count}))).status,204);return c;
}
test("ADM06D2A generation privileges deny runtime/probe mutation and private helper execution",async()=>{
 const g=await generation("membership",memberA);assert.ok(g>0n);
 for(const pool of [mfa,runtime]){
  await assert.rejects(pool.query("SELECT * FROM fmr_mfa.security_generation"),e=>e.code==="42501");
  await assert.rejects(pool.query("SELECT fmr_mfa.invalidate_generation('membership',$1)",[memberA]),e=>e.code==="42501");
 }
 for(const q of ["UPDATE fmr_mfa.security_generation SET generation=1","DELETE FROM fmr_mfa.security_generation","TRUNCATE fmr_mfa.security_generation","INSERT INTO fmr_mfa.security_generation VALUES('membership',1,1)"]){
  await assert.rejects(probe.query(q),e=>e.code==="42501");
 }
 await assert.rejects(probe.query("SELECT fmr_mfa.invalidate_generation('membership',$1)",[memberA]),e=>e.code==="42501");
 assert.equal(await generation("membership",memberA),g);
 console.log("ADM06D2A_GENERATION_PRIVILEGES_VERIFIED");
});
test("ADM06D2A membership role ABA cannot resurrect proof and peer membership stays valid",async()=>{
 await confirmProof(a,1);await confirmProof(b,2);
 const beforeA=await generation("membership",memberA),beforeB=await generation("membership",memberB);
 await owner.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[memberA]);
 await owner.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[memberA]);
 assert.equal(await generation("membership",memberA),beforeA+2n);assert.equal(await generation("membership",memberB),beforeB);
 assert.equal(await state(a),undefined);assert.ok((await state(b)).confirmed_at);
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await invoke("sensitive",b)).status,204);
 const e=await events();assert.equal(e.length,1);assert.equal(e[0].membership_id,memberB);assert.equal(e[0].organization_id,B);
 console.log("ADM06D2A_MEMBERSHIP_ABA_VERIFIED");
});
test("ADM06D2A account status/email/password ABA invalidates both memberships, not peer account",async()=>{
 await confirmProof(a,1);const pending=await begin(b);
 const c=await begin(otherSession),signed=assertion(c,{id:Buffer.from(c.publicKey.allowCredentials[0].id,"base64url"),privateKey:foreignKey.privateKey});
 assert.equal((await invoke("confirm",otherSession,signed)).status,204);
 const g=await generation("account",user),peer=await generation("account",other);
 const tx=await owner.connect();
 try{
  await tx.query("BEGIN");
  await tx.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[user]);
  await tx.query("UPDATE public.users SET status='approved' WHERE id=$1",[user]);
  await tx.query("UPDATE public.users SET email=$2 WHERE id=$1",[user,"changed-"+email]);
  await tx.query("UPDATE public.users SET email=$2 WHERE id=$1",[user,email]);
  await tx.query("UPDATE public.users SET password=$2 WHERE id=$1",[user,await bcrypt.hash("changed-"+tag,10)]);
  await tx.query("UPDATE public.users SET password=$2 WHERE id=$1",[user,hash]);
  await tx.query("COMMIT");
 }catch(e){await tx.query("ROLLBACK");throw e;}finally{tx.release();}
 assert.equal(await generation("account",user),g+6n);assert.equal(await generation("account",other),peer);
 assert.equal(await state(a),undefined);assert.equal(await state(b),undefined);
 assert.equal((await invoke("sensitive",a)).status,403);
 assert.equal((await invoke("confirm",b,assertion(pending,{count:2}))).status,403);
 assert.equal((await invoke("sensitive",otherSession)).status,204);
 const e=await events();assert.equal(e.length,1);assert.equal(e[0].user_id,other);
 console.log("ADM06D2A_ACCOUNT_ABA_VERIFIED");
});
test("ADM06D2A organization suspension/restoration invalidates only its own proofs",async()=>{
 await confirmProof(a,1);await confirmProof(b,2);
 const g=await generation("organization",A),peer=await generation("organization",B);
 await owner.query("UPDATE public.organizations SET status='suspended' WHERE organization_id=$1",[A]);
 await owner.query("UPDATE public.organizations SET status='active' WHERE organization_id=$1",[A]);
 assert.equal(await generation("organization",A),g+2n);assert.equal(await generation("organization",B),peer);
 assert.equal(await state(a),undefined);assert.ok((await state(b)).confirmed_at);
 assert.equal((await invoke("sensitive",a)).status,403);assert.equal((await invoke("sensitive",b)).status,204);
 assert.equal((await events())[0].organization_id,B);
 console.log("ADM06D2A_ORGANIZATION_ABA_VERIFIED");
});
test("ADM06D2A credential disable/restore and deletion/recreation invalidate all account proofs",async()=>{
 await confirmProof(a,1);const pending=await begin(b);
 const g=await generation("credential",user);
 await probe.query("UPDATE fmr_mfa.credential SET disabled=true WHERE user_id=$1",[user]);
 await probe.query("UPDATE fmr_mfa.credential SET disabled=false WHERE user_id=$1",[user]);
 await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[user]);
 await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key) VALUES($1,$2,$3)",[user,credentialId,publicKey]);
 assert.equal(await generation("credential",user),g+4n);
 assert.equal(await state(a),undefined);assert.equal(await state(b),undefined);
 assert.equal((await invoke("sensitive",a)).status,403);
 assert.equal((await invoke("confirm",b,assertion(pending,{count:2}))).status,403);
 assert.equal(await currentCount(),0);assert.equal((await events()).length,0);
 console.log("ADM06D2A_CREDENTIAL_ABA_VERIFIED");
});
test("ADM06D2A failed authority transaction rolls back epoch and proof deletion",async()=>{
 await confirmProof(a,1);const g=await generation("membership",memberA),proof=await state(a);
 const tx=await owner.connect();
 try{
  await tx.query("BEGIN");
  await tx.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[memberA]);
  await tx.query("ROLLBACK");
 }catch(e){await tx.query("ROLLBACK");throw e;}finally{tx.release();}
 assert.equal(await generation("membership",memberA),g);
 assert.equal((await state(a)).challenge_id,proof.challenge_id);
 assert.equal((await invoke("sensitive",a)).status,204);
 assert.equal((await events()).length,1);
 console.log("ADM06D2A_TRANSACTIONAL_ROLLBACK_VERIFIED");
});
test("ADM06D2A concurrent authority change and sensitive operation fail closed",async()=>{
 await confirmProof(a,1);const g=await generation("membership",memberA);
 const tx=await owner.connect();let pending;
 try{
  await tx.query("BEGIN");
  await tx.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[memberA]);
  await tx.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[memberA]);
  pending=invoke("sensitive",a);
  // Hold the authoritative row lock while the concurrent request starts.
  // A denial is required even though the final role is again admin.
  await new Promise(resolve=>setTimeout(resolve,100));
  await tx.query("COMMIT");
 }catch(e){await tx.query("ROLLBACK");throw e;}finally{tx.release();}
 assert.equal((await pending).status,403);assert.equal(await generation("membership",memberA),g+2n);
 assert.equal(await state(a),undefined);assert.equal((await events()).length,0);
 console.log("ADM06D2A_CONCURRENT_AUTHORITY_VERIFIED");
});
test("ADM06D2A profile/activity/counter updates do not invalidate proof; revoked session cannot resurrect",async()=>{
 const accountBefore=await generation("account",user),memberBefore=await generation("membership",memberA),credBefore=await generation("credential",user),orgBefore=await generation("organization",A);
 await confirmProof(a,1);
 // Only benign display fields and activity are updated here.
 await owner.query("UPDATE public.users SET firstname='Synthetic' WHERE id=$1",[user]);
 await owner.query("UPDATE public.organizations SET display_name='Synthetic renamed' WHERE organization_id=$1",[A]);
 await runtime.query("UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=$1",[a.session.sid]);
 assert.equal(await generation("account",user),accountBefore);assert.equal(await generation("membership",memberA),memberBefore);
 assert.equal(await generation("credential",user),credBefore);assert.equal(await generation("organization",A),orgBefore);
 assert.ok((await state(a)).confirmed_at);assert.equal(await currentCount(),1);
 assert.equal(await revokeOpaqueSession(runtime,{mode:"tenant",credential:a.credential,expectedVersion:a.session.sessionVersion}),true);
 assert.equal(await state(a),undefined);
 // Test-only restoration by fixture owner, not an exposed lifecycle operation.
 await owner.query("UPDATE public.user_sessions SET revoked_at=NULL,revocation_reason=NULL WHERE id=$1",[a.session.sid]);
 assert.equal((await invoke("sensitive",a)).status,403);
 assert.equal((await events()).length,0);
 console.log("ADM06D2A_SESSION_AND_BENIGN_CHANGES_VERIFIED");
});

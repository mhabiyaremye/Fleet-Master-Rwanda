"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {randomUUID,randomBytes,createHash}=require("node:crypto");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D1_INTEGRATION!=="1"||process.env.RUN_ADM06D2B2_INTEGRATION!=="1")throw Error("Disposable enrollment only");
process.env.TENANT_ONLY_MODE="true";
const {createEnrollmentService}=require("../src/modules/auth/enrollment-service.cjs");
const {issueOpaqueSession}=require("../src/modules/auth/opaque-session.repository.js");
const {generateSessionCredential,digestSessionCredential}=require("../src/modules/auth/session-credential.js");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:5000};
const sha=v=>createHash("sha256").update(v).digest();
test("ADM06D2B2 PostgreSQL trusted issuance and Chromium registration", {timeout:120000},async()=>{
 const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
 const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
 const executor=new Pool({...config,user:"fleet_master_enrollment_ci",password:"ci_only_enrollment"});
 const probe=new Pool({...config,user:"fleet_master_mfa_probe",password:"ci_only_mfa_probe"});
 const issuer=new Pool({...config,user:"fleet_master_enrollment_issuer_ci",password:"ci_only_enrollment_issuer"});
 const {mkdtempSync,readFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os"),{join,resolve}=require("node:path");
 const {execFileSync,spawn}=require("node:child_process"),{X509Certificate}=require("node:crypto");
 const https=require("node:https"),express=require("express");
 const {verifyRegistrationResponse}=require("@simplewebauthn/server");
 const dir=mkdtempSync(join(tmpdir(),"fmr-enrollment-"));let server,user,org,session,verifiedRegistration;
 try{
  const tag=randomUUID(),hash=await bcrypt.hash("synthetic-"+tag,10);
  user=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[tag+"@example.invalid",hash])).rows[0].id;
  org=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Enrollment fixture',$1,'active') RETURNING organization_id",[tag])).rows[0].organization_id;
  await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[org,user,randomUUID()]);
  session=await issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:user,verifiedPasswordHash:hash,organizationId:org});assert.ok(session);
  const digest=digestSessionCredential(session.credential),version=session.session.sessionVersion,grant=generateSessionCredential();
  for(const pool of [runtime,executor])await assert.rejects(pool.query("SELECT fmr_mfa.issue_enrollment_bootstrap($1,$2,$3)",[digest,version,digestSessionCredential(grant)]),e=>e.code==="42501");
  await assert.rejects(executor.query("SELECT * FROM fmr_mfa.enrollment_bootstrap"),e=>e.code==="42501");
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],{stdio:"ignore"});
  const cert=readFileSync(certPath),pin=sha(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).toString("base64");
  const app=express();app.disable("x-powered-by");app.use(express.json({limit:"16kb",inflate:false}));
  server=https.createServer({key:readFileSync(keyPath),cert},app);
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const origin="https://localhost:"+server.address().port,service=createEnrollmentService({pool:executor,origin});
  assert.equal(await service.begin({digest,version,grant}),null);
  assert.equal((await issuer.query("SELECT fmr_mfa.issue_enrollment_bootstrap($1,$2,$3) ok",[digest,version,digestSessionCredential(grant)])).rows[0].ok,true);
  assert.equal(await service.begin({digest,version,grant:generateSessionCredential()}),null);
  assert.equal(await service.begin({digest,version:randomUUID(),grant}),null);
  const results=await Promise.all([service.begin({digest,version,grant}),service.begin({digest,version,grant})]);
  assert.equal(results.filter(Boolean).length,1);const candidate=results.find(Boolean);
  assert.equal(await service.begin({digest,version,grant}),null);
  assert.equal(await service.finish({digest,version,challengeId:candidate.challengeId,response:{}}),false);
  // Browser harness is not an application route. It is bound to one synthetic
  // session and one TLS loopback origin; no real credentials or grant exposed.
  app.get("/",(_req,res)=>res.type("html").send("<!doctype html><title>Disposable enrollment</title>"));
  app.post("/finish",async(req,res)=>{
   if(!req.secure||req.headers.origin!==origin||req.headers["x-fmr-request"]!=="1")return res.sendStatus(403);
   try{
    const accepted=await service.finish({digest,version,challengeId:candidate.challengeId,response:req.body});
    if(accepted){
     // Independent test oracle: verify the original browser response against
     // the issued challenge, not the response-derived challenge.
     const result=await verifyRegistrationResponse({response:req.body,expectedChallenge:candidate.publicKey.challenge,
      expectedOrigin:origin,expectedRPID:"localhost",requireUserVerification:true,supportedAlgorithmIDs:[-7]});
     assert.equal(result.verified,true);
     const credential=result.registrationInfo.credential;
     assert.ok(Number.isInteger(credential.counter)&&credential.counter>=0&&credential.counter<=4294967295);
     verifiedRegistration={id:credential.id,counter:credential.counter};
    }
    return res.sendStatus(accepted?204:403);
   }catch{return res.sendStatus(503);}
  });
  const script=resolve(__dirname,"../../frontend/tests/browser/enrollment_workflow.py");
  await new Promise((ok,fail)=>{
   const child=spawn("python3",[script],{env:{...process.env,FMR_ENROLLMENT_BROWSER_FIXTURE:JSON.stringify({origin,pin,options:candidate.publicKey})},stdio:["ignore","pipe","pipe"]});
   let out="",err="";child.stdout.on("data",v=>{out+=v});child.stderr.on("data",v=>{err+=v});
   const timer=setTimeout(()=>{child.kill("SIGKILL");fail(Error("Enrollment browser timeout"));},90000);
   child.once("error",e=>{clearTimeout(timer);fail(e);});
   child.once("close",code=>{clearTimeout(timer);if(code===0&&out.includes("ADM06D2B2_CHROMIUM_REGISTRATION_PASSED"))ok();else fail(Error("Enrollment browser failed: "+err.slice(-1200)));});
  });
  const {rows}=await probe.query("SELECT credential_id,public_key,sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user]);
  assert.equal(rows.length,1);assert.ok(rows[0].credential_id.length>=16);
  assert.ok(verifiedRegistration,"Independent registration verification required");
  assert.equal(rows[0].credential_id.toString("base64url"),verifiedRegistration.id);
  assert.equal(Number(rows[0].sign_count),verifiedRegistration.counter);
  console.log("ADM06D2B2_AUTHENTICATOR_COUNTER_PERSISTENCE_VERIFIED");
  assert.equal(require("node:crypto").createPublicKey({key:rows[0].public_key,type:"spki",format:"der"}).asymmetricKeyDetails.namedCurve,"prime256v1");
  assert.equal((await issuer.query("SELECT fmr_mfa.issue_enrollment_bootstrap($1,$2,$3) ok",[digest,version,digestSessionCredential(generateSessionCredential())])).rows[0].ok,false);
  console.log("ADM06D2B2_POSTGRES_CHROMIUM_ENROLLMENT_VERIFIED");
 }finally{
  if(server?.listening)await new Promise(ok=>server.close(ok));rmSync(dir,{recursive:true,force:true});
  try{if(user){await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[user]);await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[user]);await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);await owner.query("DELETE FROM public.users WHERE id=$1",[user]);}if(org)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);}
  finally{await Promise.all([owner.end(),runtime.end(),executor.end(),probe.end(),issuer.end()]);}
 }
});

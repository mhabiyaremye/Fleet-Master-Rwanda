"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {randomUUID,randomBytes,createHash,createPublicKey,generateKeyPairSync,verify,X509Certificate}=require("node:crypto");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D2C3_INTEGRATION!=="1"||process.env.RUN_ADM06D2C2_INTEGRATION!=="1"||process.env.RUN_ADM06D2B2_INTEGRATION!=="1"||process.env.RUN_ADM06D1_INTEGRATION!=="1")throw Error("Disposable assertion only");
process.env.TENANT_ONLY_MODE="true";
const {createPreauthService}=require("../src/modules/auth/preauth-service.cjs");
const {createAssertionVerifier,clientDataPolicy,authenticatorPolicy}=require("../src/modules/auth/assertion-verification.cjs");
const {registrationOptions,verifyEnrollment}=require("../src/modules/auth/enrollment-registration.cjs");
const {createAdmissionIntegrationPool}=require("../src/modules/auth/admitted-credential-verifier.mts");
const {mkdtempSync,readFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os"),{join,resolve}=require("node:path");
const {execFileSync,spawn}=require("node:child_process");
const https=require("node:https"),express=require("express");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:3000};
const sha=v=>createHash("sha256").update(v).digest();
test("ADM06D2C3 isolated client and authenticator metadata policy",()=>{
 const origin="https://localhost:9443";
 const client={type:"webauthn.get",challenge:randomBytes(32).toString("base64url"),origin,crossOrigin:false};
 assert.equal(clientDataPolicy(client,origin),true);
 for(const [label,metadata] of [
  ["incorrect ceremony",{...client,type:"webauthn.create"}],
  ["incorrect origin",{...client,origin:"https://localhost:9444"}],
  ["cross-origin context",{...client,crossOrigin:true}],
  ["malformed challenge",{...client,challenge:"invalid"}],
  ["missing provenance",{type:client.type,challenge:client.challenge,origin}],
  ["unexpected metadata",{...client,extra:true}]
 ])assert.equal(clientDataPolicy(metadata,origin),false,label);
 const policy={rpHash:sha("localhost"),flags:5,counter:2,prior:1};
 assert.equal(authenticatorPolicy(policy),true);
 for(const [label,metadata] of [
  ["unrelated RP",{...policy,rpHash:sha("example.invalid")}],
  ["missing presence",{...policy,flags:4}],
  ["missing verification",{...policy,flags:1}],
  ["backup eligible",{...policy,flags:13}],
  ["backed up",{...policy,flags:29}],
  ["unsupported extension",{...policy,flags:133}],
  ["unchanged counter",{...policy,counter:1}],
  ["counter rollback",{...policy,counter:0}],
  ["counter out of range",{...policy,counter:4294967296}]
 ])assert.equal(authenticatorPolicy(metadata),false,label);
 console.log("ADM06D2C3_AUTHENTICATOR_POLICY_VERIFIED");
});
test("ADM06D2C3 genuine Chromium preauth claim and assertion, no business session",{timeout:120000},async()=>{
 const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
 const probe=new Pool({...config,user:"fleet_master_mfa_probe",password:"ci_only_mfa_probe"});
 const issuer=new Pool({...config,user:"fleet_master_preauth_issuer_ci",password:"ci_only_preauth_issuer"});
 const claim=new Pool({...config,user:"fleet_master_preauth_claim_ci",password:"ci_only_preauth_claim"});
 const admission=createAdmissionIntegrationPool();
 const dir=mkdtempSync(join(tmpdir(),"fmr-assertion-"));
 let server,user,org,foreignOrg,registration,attempt,accepted=false,callbackCount=0,registrationCounter,rejectionCount=0,tenantDenied=false;
 try{
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  // Independent synthetic suite: reset only admission fixture buckets, never leases.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  await admission.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
  const tag=randomUUID(),email=tag+"@example.invalid",password="synthetic-"+tag,hash=await bcrypt.hash(password,10);
  user=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[email,hash])).rows[0].id;
  org=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Assertion fixture',$1,'active') RETURNING organization_id",[tag])).rows[0].organization_id;
  await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[org,user,randomUUID()]);
  foreignOrg=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Unrelated assertion fixture',$1,'active') RETURNING organization_id",[randomUUID()])).rows[0].organization_id;
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],{stdio:"ignore"});
  const cert=readFileSync(certPath),pin=sha(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).toString("base64");
  const app=express();app.disable("x-powered-by");app.use(express.json({limit:"16kb",inflate:false}));
  server=https.createServer({key:readFileSync(keyPath),cert},app);
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const origin="https://localhost:"+server.address().port;
  const enroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:email});
  const service=await createPreauthService({issuerPool:issuer,claimPool:claim,admissionPool:admission,admissionKey:randomBytes(32)});
  const verifyAssertion=createAssertionVerifier({origin});
  assert.throws(()=>createAssertionVerifier({origin:"https://example.invalid"}),/Disposable assertion only/);
  const allowed=req=>req.secure&&req.headers["x-fmr-request"]==="1";
  // Loopback test harness only. Trusted synthetic fixture seeds the verified
  // browser registration; no business session or application route exists.
  app.get("/",(_req,res)=>res.type("html").send("<!doctype html><title>Disposable assertion</title>"));
  app.post("/finish",async(req,res)=>{
   if(!allowed(req)||req.headers.origin!==origin||registration)return res.sendStatus(403);
   try{
    const verified=await verifyEnrollment({response:req.body,expectedChallengeDigest:enroll.challengeDigest,origin});
    if(!verified)return res.sendStatus(403);
    await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,$4)",[user,verified.credentialId,verified.spki,verified.counter]);
    registration=verified;registrationCounter=verified.counter;
    return res.sendStatus(204);
   }catch{return res.sendStatus(503);}
  });
  app.get("/assertion-options",async(req,res)=>{
   if(!allowed(req)||!registration||attempt)return res.sendStatus(403);
   try{
    // Password is synthetic server-side fixture input, not browser login UI.
    const unrelated=await service.begin({email,password,organizationId:String(foreignOrg)},req);
    assert.equal(unrelated.status,401);
    assert.deepEqual(Object.keys(unrelated),["status"]);
    tenantDenied=true;
    attempt=await service.begin({email,password,organizationId:String(org)},req);
    if(attempt.status!==200)return res.sendStatus(403);
    return res.json(attempt.publicKey);
   }catch{return res.sendStatus(503);}
  });
  app.post("/assertion-verify",async(req,res)=>{
   if(!allowed(req)||req.headers.origin!==origin||attempt?.status!==200)return res.sendStatus(403);
   try{
    let evidence;
    const outcome=await service.withClaim(attempt,req,async snapshot=>{
     callbackCount++;
     evidence=await verifyAssertion(snapshot,req.body);
     if(!evidence)throw Error("Assertion denied");
     // Independent signature oracle over genuine browser evidence.
     const data=req.body.response,key=createPublicKey({key:snapshot.publicKey,type:"spki",format:"der"});
     const signed=Buffer.concat([Buffer.from(data.authenticatorData,"base64url"),sha(Buffer.from(data.clientDataJSON,"base64url"))]);
     assert.equal(verify("sha256",signed,key,Buffer.from(data.signature,"base64url")),true);
     assert.ok(evidence.newCounter>registrationCounter);
     // Pure verifier rejection witnesses use synthetic copies only; they do
     // not retry a claim, create authority, or write any database state.
     const changed={...snapshot,challengeDigest:randomBytes(32)};
     assert.equal(await verifyAssertion(changed,req.body),null);
     assert.equal(await verifyAssertion({...snapshot,signCount:String(evidence.newCounter)},req.body),null);
     assert.equal(await verifyAssertion({...snapshot,credentialId:randomBytes(32)},req.body),null);
     assert.equal(await verifyAssertion(snapshot,{...req.body,response:{...data,userHandle:randomBytes(32).toString("base64url")}}),null);
     assert.equal(await createAssertionVerifier({origin:"https://localhost:1"})(snapshot,req.body),null);
     // All cases are in-process rejection checks using this ephemeral browser
     // fixture. No requests to external services or production credentials.
     const foreignKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({type:"spki",format:"der"});
     const invalidCases=[
      ["missing response",snapshot,null],
      ["unexpected field",snapshot,{...req.body,unexpected:true}],
      ["unsupported extension",snapshot,{...req.body,clientExtensionResults:{unexpected:true}}],
      ["missing signature",snapshot,{...req.body,response:{...data,signature:""}}],
      ["invalid signature encoding",snapshot,{...req.body,response:{...data,signature:"!"}}],
      ["oversized client data",snapshot,{...req.body,response:{...data,clientDataJSON:Buffer.alloc(2049).toString("base64url")}}],
      ["malformed authenticator data",snapshot,{...req.body,response:{...data,authenticatorData:"AA"}}],
      ["unrelated public key",{...snapshot,publicKey:foreignKey},req.body],
      ["invalid counter",{...snapshot,signCount:"4294967296"},req.body],
      ["unsupported credential type",snapshot,{...req.body,type:"invalid"}],
      ["missing user handle field",snapshot,{...req.body,response:Object.fromEntries(Object.entries(data).filter(([k])=>k!=="userHandle"))}]
     ];
     for(const [name,context,payload] of invalidCases){
      assert.equal(await verifyAssertion(context,payload),null,name);
      rejectionCount++;
     }
     assert.equal(rejectionCount,11);
     // Confirm denial checks did not alter the original valid fixture.
     assert.deepEqual(await verifyAssertion(snapshot,req.body),evidence);
    });
    if(outcome.status!==204||!evidence)return res.sendStatus(403);
    accepted=true;
    return res.sendStatus(204);
   }catch{return res.sendStatus(503);}
  });
  const script=resolve(__dirname,"../../frontend/tests/browser/enrollment_workflow.py");
  await new Promise((ok,fail)=>{
   const child=spawn("python3",[script],{env:{...process.env,FMR_ENROLLMENT_BROWSER_FIXTURE:JSON.stringify({origin,pin,options:enroll.options})},stdio:["ignore","pipe","pipe"]});
   let out="",err="";child.stdout.on("data",v=>{out+=v});child.stderr.on("data",v=>{err+=v});
   const timer=setTimeout(()=>{child.kill("SIGKILL");fail(Error("Assertion browser timeout"));},90000);
   child.once("error",e=>{clearTimeout(timer);fail(e);});
   child.once("close",code=>{clearTimeout(timer);if(code===0&&out.includes("ADM06D2B2_CHROMIUM_REGISTRATION_PASSED"))ok();else fail(Error("Assertion browser failed: "+err.slice(-1000)));});
  });
  assert.equal(accepted,true);assert.equal(callbackCount,1);
  assert.equal(tenantDenied,true);assert.equal(rejectionCount,11);
  console.log("ADM06D2C3_BOUNDED_REJECTION_CONTRACT_VERIFIED");
  console.log("ADM06D2C3_UNRELATED_TENANT_DENIED_VERIFIED");
  console.log("ADM06D2C3_CHROMIUM_CLAIM_ASSERTION_VERIFIED");
  assert.equal((await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[user])).rows[0].n,0);
  const stored=(await probe.query("SELECT sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0];
  assert.equal(Number(stored.sign_count),registrationCounter);
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  console.log("ADM06D2C3_NO_SESSION_OR_COUNTER_MUTATION_VERIFIED");
 }finally{
  if(server?.listening)await new Promise(ok=>server.close(ok));
  rmSync(dir,{recursive:true,force:true});
  try{
   if(user){await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[user]);await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);await owner.query("DELETE FROM public.users WHERE id=$1",[user]);}
   if(org)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);
   if(foreignOrg)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[foreignOrg]);
  }finally{await Promise.all([owner.end(),probe.end(),issuer.end(),claim.end(),admission.end()]);}
 }
});

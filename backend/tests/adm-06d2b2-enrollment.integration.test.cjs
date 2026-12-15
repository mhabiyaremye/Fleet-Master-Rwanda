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
 const {verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse}=require("@simplewebauthn/server");
 const dir=mkdtempSync(join(tmpdir(),"fmr-enrollment-"));let server,user,org,session,verifiedRegistration,assertionOptions,assertionAccepted=false,negativeChecksDone=false,commitFaultTested=false;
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
    if(!negativeChecksDone){
     // Mutate only synthetic browser evidence, never log the response.
     const {verifyEnrollment}=require("../src/modules/auth/enrollment-registration.cjs");
     const expectedChallengeDigest=sha(Buffer.from(candidate.publicKey.challenge,"ascii"));
     const base=req.body;
     const verify=response=>verifyEnrollment({response,expectedChallengeDigest,origin});
     assert.ok(await verify(base),"Unmodified positive control");
     const changeClient=patch=>{
      const v=structuredClone(base);
      const data=JSON.parse(Buffer.from(v.response.clientDataJSON,"base64url").toString("utf8"));
      Object.assign(data,patch);
      v.response.clientDataJSON=Buffer.from(JSON.stringify(data)).toString("base64url");
      return v;
     };
     const mutations=[
      changeClient({origin:"https://localhost:1"}),
      changeClient({challenge:randomBytes(32).toString("base64url")}),
      changeClient({crossOrigin:true}),
      changeClient({type:"webauthn.get"}),
      {...base,rawId:randomBytes(32).toString("base64url")},
      {...base,clientExtensionResults:{unexpected:true}},
      {...base,response:{...base.response,attestationObject:"AA"}},
      {...base,response:{...base.response,clientDataJSON:base.response.clientDataJSON+"="}}
     ];
     // Locate the RP hash in the genuine none-attestation object; mutate
     // only the known authenticator-data hash or flag byte.
     const att=Buffer.from(base.response.attestationObject,"base64url");
     const rp=sha("localhost"),offset=att.indexOf(rp);
     assert.ok(offset>=0&&offset+32<att.length);
     const altered=fn=>{const bytes=Buffer.from(att);fn(bytes);return {...base,response:{...base.response,attestationObject:bytes.toString("base64url")}};};
     assert.ok(att[offset+32]&4,"Positive control requires UV");
     mutations.push(altered(b=>{b[offset]^=1;}),altered(b=>{b[offset+32]&=~4;}),altered(b=>{b[offset+32]&=~1;}));
     for(const mutant of mutations){
      assert.equal(await verify(mutant),null);
      assert.equal(await service.finish({digest,version,challengeId:candidate.challengeId,response:mutant}),false);
     }
     assert.equal(Number((await probe.query("SELECT count(*) n FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0].n),0);
     negativeChecksDone=true;
     console.log("ADM06D2B2_CRYPTOGRAPHIC_REJECTIONS_VERIFIED "+mutations.length);
    }
    // Inject acknowledgement loss at the client boundary, after real PostgreSQL
    // COMMIT or real ROLLBACK. The adapter cannot distinguish these exceptions.
    const faultPool=(mode)=>{let first=true;return {connect:async()=>{
     if(!first&&mode==="rollback-unavailable")throw Error("Synthetic reconciliation unavailable");
     const c=await executor.connect(),inject=first;first=false;
     return {query:async(sql,args)=>{
      if(inject&&sql==="COMMIT"){
       await c.query(mode.startsWith("rollback")?"ROLLBACK":"COMMIT");
       throw Error("Synthetic acknowledgement loss");
      }
      return c.query(sql,args);
     },release:destroy=>c.release(destroy)};
    }};};
    let accepted;
    if(!commitFaultTested){
     const input={digest,version,challengeId:candidate.challengeId,response:req.body};
     const rollbackService=createEnrollmentService({pool:faultPool("rollback"),origin});
     await assert.rejects(rollbackService.finish(input),/Enrollment outcome unavailable or uncertain/);
     assert.equal(Number((await probe.query("SELECT count(*) n FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0].n),0);
     console.log("ADM06D2B2_ROLLBACK_ACK_LOSS_UNRESOLVED");
     const unavailableService=createEnrollmentService({pool:faultPool("rollback-unavailable"),origin});
     await assert.rejects(unavailableService.finish(input),/Enrollment outcome unavailable or uncertain/);
     assert.equal(Number((await probe.query("SELECT count(*) n FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0].n),0);
     console.log("ADM06D2B2_RECONCILIATION_UNAVAILABLE_DENIED");
     // An explicit fixture retry is allowed only because the test oracle knows
     // rollback occurred. The service never retries automatically.
     const committedService=createEnrollmentService({pool:faultPool("committed"),origin});
     accepted=await committedService.finish(input);
     assert.equal(accepted,true);
     assert.equal(Number((await probe.query("SELECT count(*) n FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0].n),1);
     commitFaultTested=true;
    }else accepted=await service.finish({digest,version,challengeId:candidate.challengeId,response:req.body});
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
  // Interoperability witness only: no login issuance or live assertion route.
  app.get("/assertion-options",async(req,res)=>{
   if(!req.secure||req.headers["x-fmr-request"]!=="1"||!verifiedRegistration||assertionOptions)return res.sendStatus(403);
   try{
    const {rows:[stored]}=await probe.query("SELECT credential_id,public_key,sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user]);
    assert.ok(stored);
    assertionOptions=await generateAuthenticationOptions({rpID:"localhost",allowCredentials:[{id:stored.credential_id.toString("base64url"),transports:["internal"]}],userVerification:"required"});
    return res.json(assertionOptions);
   }catch{return res.sendStatus(503);}
  });
  app.post("/assertion-verify",async(req,res)=>{
   if(!req.secure||req.headers.origin!==origin||req.headers["x-fmr-request"]!=="1"||!assertionOptions||assertionAccepted)return res.sendStatus(403);
   try{
    const {rows:[stored]}=await probe.query("SELECT credential_id,public_key,sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user]);
    const key=require("node:crypto").createPublicKey({key:stored.public_key,type:"spki",format:"der"});
    const jwk=key.export({format:"jwk"});
    assert.equal(jwk.crv,"P-256");
    // Reconstruct the library's ES256 COSE representation solely from the persisted SPKI.
    const cose=Buffer.concat([Buffer.from([0xa5,1,2,3,0x26,0x20,1,0x21,0x58,32]),Buffer.from(jwk.x,"base64url"),Buffer.from([0x22,0x58,32]),Buffer.from(jwk.y,"base64url")]);
    const credential={id:stored.credential_id.toString("base64url"),publicKey:cose,counter:Number(stored.sign_count)};
    const response=req.body;
    if(response.id!==credential.id||response.rawId!==credential.id)return res.sendStatus(403);
    const result=await verifyAuthenticationResponse({response,expectedChallenge:assertionOptions.challenge,expectedOrigin:origin,expectedRPID:"localhost",credential,requireUserVerification:true});
    assert.equal(result.verified,true);
    assert.ok(result.authenticationInfo.newCounter>credential.counter);
    assert.equal(result.authenticationInfo.credentialDeviceType,"singleDevice");
    assert.equal(result.authenticationInfo.credentialBackedUp,false);
    const signed=Buffer.concat([Buffer.from(response.response.authenticatorData,"base64url"),sha(Buffer.from(response.response.clientDataJSON,"base64url"))]);
    assert.equal(require("node:crypto").verify("sha256",signed,key,Buffer.from(response.response.signature,"base64url")),true);
    assertionAccepted=true;
    console.log("ADM06D2B2_PERSISTED_KEY_ASSERTION_VERIFIED");
    return res.sendStatus(204);
   }catch{return res.sendStatus(403);}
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
  assert.ok(negativeChecksDone,"Browser cryptographic rejection controls required");
  assert.equal(assertionAccepted,true,"Persisted key assertion required");
  assert.equal(commitFaultTested,true,"Commit acknowledgement loss test required");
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


 // Direct SQL adversarial checks exercise the trusted executor boundary with
 // synthetic verifier outputs. They do not claim a browser ceremony.
 async function withEnrollmentSubjects(run){
  const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
  const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
  const executor=new Pool({...config,user:"fleet_master_enrollment_ci",password:"ci_only_enrollment"});
  const probe=new Pool({...config,user:"fleet_master_mfa_probe",password:"ci_only_mfa_probe"});
  const issuer=new Pool({...config,user:"fleet_master_enrollment_issuer_ci",password:"ci_only_enrollment_issuer"});
  const clock=new Pool({...config,user:"fleet_master_enrollment_clock_ci",password:"ci_only_enrollment_clock"});
  const users=[],orgs=[],tag=randomUUID();
  const hash=await bcrypt.hash("synthetic-"+tag,10);
  const key=require("node:crypto").generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({type:"spki",format:"der"});
  const ok=async(pool,sql,args)=>(await pool.query(sql,args)).rows[0].ok;
  async function subject(){
   const user=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[randomUUID()+"@example.invalid",hash])).rows[0].id;users.push(user);
   const org=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Enrollment adversarial fixture',$1,'active') RETURNING organization_id",[randomUUID()])).rows[0].organization_id;orgs.push(org);
   const member=(await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3) RETURNING membership_id",[org,user,randomUUID()])).rows[0].membership_id;
   const session=await issueOpaqueSession(runtime,{mode:"tenant",verifiedUserId:user,verifiedPasswordHash:hash,organizationId:org});assert.ok(session);
   return {user,org,member,session,digest:digestSessionCredential(session.credential),version:session.session.sessionVersion,grant:randomBytes(32),id:randomUUID(),challenge:randomBytes(32),credential:randomBytes(32)};
  }
  const issue=s=>ok(issuer,"SELECT fmr_mfa.issue_enrollment_bootstrap($1,$2,$3) ok",[s.digest,s.version,s.grant]);
  const begin=s=>ok(executor,"SELECT fmr_mfa.begin_enrollment($1,$2,$3,$4,$5) ok",[s.digest,s.version,s.grant,s.id,s.challenge]);
  const finish=(s,pool=executor)=>ok(pool,"SELECT fmr_mfa.finish_enrollment($1,$2,$3,$4,$5,$6,$7) ok",[s.digest,s.version,s.id,s.challenge,s.credential,key,7]);
  const count=async s=>Number((await probe.query("SELECT count(*) AS n FROM fmr_mfa.credential WHERE user_id=$1",[s.user])).rows[0].n);
  const prepare=async()=>{const s=await subject();assert.equal(await issue(s),true);assert.equal(await begin(s),true);return s;};
  try{await run({owner,runtime,executor,probe,issuer,clock,subject,issue,begin,finish,count,prepare});}
  finally{
   try{for(const u of users){await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[u]);await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[u]);await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[u]);await owner.query("DELETE FROM public.users WHERE id=$1",[u]);}for(const o of orgs)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[o]);}
   finally{await Promise.all([owner.end(),runtime.end(),executor.end(),probe.end(),issuer.end(),clock.end()]);}
  }
 }
 test("ADM06D2B2 peer tenant, session and challenge substitution deny",async()=>{
  await withEnrollmentSubjects(async({prepare,finish,count})=>{
   const a=await prepare(),b=await prepare();
   for(const patch of [{digest:b.digest,version:b.version},{version:randomUUID()},{id:b.id},{challenge:b.challenge}]){
    assert.equal(await finish({...a,...patch}),false);
    assert.equal(await count(a),0);assert.equal(await count(b),0);
   }
   assert.equal(await finish(a),true);assert.equal(await count(a),1);assert.equal(await count(b),0);
   console.log("ADM06D2B2_SUBSTITUTION_DENIED");
  });
 });
 test("ADM06D2B2 authority generation change and restoration deny stale enrollment",async()=>{
  await withEnrollmentSubjects(async({prepare,owner,finish,count})=>{
   const a=await prepare();
   // Role restoration cannot restore the captured authority generation.
   await owner.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[a.member]);
   await owner.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[a.member]);
   assert.equal(await finish(a),false);assert.equal(await count(a),0);
   console.log("ADM06D2B2_AUTHORITY_RESTORATION_DENIED");
  });
 });
 test("ADM06D2B2 credential collision and concurrent finalization are atomic",async()=>{
  await withEnrollmentSubjects(async({prepare,finish,count})=>{
   const a=await prepare(),b=await prepare();
   const result=await Promise.all([finish(a),finish(a)]);
   assert.equal(result.filter(Boolean).length,1);
   assert.equal(await finish({...b,credential:a.credential}),false);
   assert.equal(await count(a),1);assert.equal(await count(b),0);
   assert.equal(await finish(b),true);assert.equal(await count(b),1);
   console.log("ADM06D2B2_COLLISION_CONCURRENCY_VERIFIED");
  });
 });
 test("ADM06D2B2 rollback preserves challenge and prevents partial persistence",async()=>{
  await withEnrollmentSubjects(async({prepare,executor,finish,count})=>{
   const a=await prepare(),c=await executor.connect();
   try{await c.query("BEGIN");assert.equal(await finish(a,c),true);await c.query("ROLLBACK");}
   finally{c.release();}
   assert.equal(await count(a),0);
   assert.equal(await finish(a),true);assert.equal(await count(a),1);assert.equal(await finish(a),false);
   console.log("ADM06D2B2_ROLLBACK_VERIFIED");
  });
 });

 test("ADM06D2B2 expired grant and expired challenge deny independently",async()=>{
  await withEnrollmentSubjects(async({subject,prepare,issue,begin,finish,count,clock,runtime,executor,issuer})=>{
   const a=await subject();assert.equal(await issue(a),true);
   for(const pool of [runtime,executor,issuer]){
    await assert.rejects(pool.query("SELECT fmr_mfa.expire_enrollment_fixture($1,true)",[a.user]),e=>e.code==="42501");
    await assert.rejects(pool.query("SELECT * FROM fmr_mfa.enrollment_grant_use"),e=>e.code==="42501");
   }
   assert.equal((await clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,true) ok",[a.user])).rows[0].ok,true);
   assert.equal(await begin(a),false);assert.equal(await count(a),0);
   const b=await prepare();
   assert.equal((await clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,false) ok",[b.user])).rows[0].ok,true);
   assert.equal(await finish(b),false);assert.equal(await count(b),0);
   const c=await prepare();
   assert.equal((await clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,true) ok",[c.user])).rows[0].ok,true);
   assert.equal(await finish(c),false);assert.equal(await count(c),0);
   console.log("ADM06D2B2_EXPIRATION_DENIED");
  });
 });
 test("ADM06D2B2 issued grant cannot be reused after session deletion or across subjects",async()=>{
  await withEnrollmentSubjects(async({owner,subject,prepare,issue,begin,count})=>{
   const a=await prepare(),b=await subject();
   assert.equal(await issue({...b,grant:a.grant}),false);
   await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[a.user]);
   assert.equal(await issue({...b,grant:a.grant}),false);
   assert.equal(await count(a),0);assert.equal(await count(b),0);
   assert.equal(await issue(b),true);assert.equal(await begin(b),true);
   console.log("ADM06D2B2_GRANT_REUSE_DENIED");
  });
 });
 test("ADM06D2B2 simultaneous issuance and begin use consistent account serialization",async()=>{
  await withEnrollmentSubjects(async({subject,issue,begin,issuer,executor})=>{
   const a=await subject();
   const clients=await Promise.all([issuer.connect(),executor.connect()]);
   try{
    for(const c of clients)await c.query("SET lock_timeout='3s'; SET statement_timeout='5s'");
    const result=await Promise.all([
     clients[0].query("SELECT fmr_mfa.issue_enrollment_bootstrap($1,$2,$3) ok",[a.digest,a.version,a.grant]),
     clients[1].query("SELECT fmr_mfa.begin_enrollment($1,$2,$3,$4,$5) ok",[a.digest,a.version,a.grant,a.id,a.challenge])
    ]);
    assert.equal(result[0].rows[0].ok,true);
    if(!result[1].rows[0].ok)assert.equal(await begin(a),true);
    assert.equal(await begin(a),false);assert.equal(await issue(a),false);
   }finally{for(const c of clients)c.release(true);}
   console.log("ADM06D2B2_ISSUANCE_LOCK_ORDER_VERIFIED");
  });
 });

 test("ADM06D2B2 committed concurrent authority mutation fences finalization", {timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,executor,finish,count})=>{
   const a=await prepare(),peer=await prepare();
   const mutation=await owner.connect(),finalizer=await executor.connect();
   let pending;
   try{
    await mutation.query("BEGIN");
    await mutation.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
    // Lock account first, then change and restore the membership generation
    // inside one uncommitted transaction.
    await mutation.query("SELECT id FROM public.users WHERE id=$1 FOR UPDATE",[a.user]);
    await mutation.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[a.member]);
    await mutation.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[a.member]);
    await finalizer.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
    const pid=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const blocker=(await mutation.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    pending=finish(a,finalizer).then(value=>({value}),error=>({error}));
    let observed=false;
    for(let i=0;i<100;i++){
     const {rows:[row]}=await owner.query("SELECT $1::integer=ANY(pg_blocking_pids($2::integer)) blocked",[blocker,pid]);
     if(row.blocked){observed=true;break;}
     await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.equal(observed,true,"Finalization must be observed waiting on authority transaction");
    // An unrelated tenant can finish while this account is locked.
    assert.equal(await finish(peer),true);
    await mutation.query("COMMIT");
    const outcome=await pending;
    if(outcome.error)throw outcome.error;
    assert.equal(outcome.value,false);
    assert.equal(await count(a),0);assert.equal(await count(peer),1);
    console.log("ADM06D2B2_CONCURRENT_AUTHORITY_FENCE_VERIFIED");
   }finally{
    await mutation.query("ROLLBACK").catch(()=>{});
    if(pending)await pending;
    mutation.release(true);finalizer.release(true);
   }
  });
 });

 test("ADM06D2B2 executor refuses unexpected database capabilities", {timeout:30000},async()=>{
  await withEnrollmentSubjects(async({subject,issuer,executor,issue,count})=>{
   const admin=new Pool({...config,user:"postgres",password:"ci_only_bootstrap_password"});
   try{
    const {rows:[identity]}=await admin.query("SELECT current_database() db,session_user role");
    assert.equal(identity.db,"fleet_master_assignment_test");assert.equal(identity.role,"postgres");
    const a=await subject();
    const grant=generateSessionCredential();
    a.grant=digestSessionCredential(grant);
    assert.equal(await issue(a),true);
    const service=createEnrollmentService({pool:executor,origin:"https://localhost:9443"});
    const begin=()=>service.begin({digest:a.digest,version:a.version,grant});
    const mutations=[
     ["DELETE ON TABLE fmr_mfa.credential","DELETE ON TABLE fmr_mfa.credential"],
     ["TRUNCATE ON TABLE fmr_mfa.enrollment_bootstrap","TRUNCATE ON TABLE fmr_mfa.enrollment_bootstrap"],
     ["SELECT ON TABLE fmr_mfa.enrollment_grant_use","SELECT ON TABLE fmr_mfa.enrollment_grant_use"],
     ["SELECT ON TABLE fmr_mfa.enrollment_outcome","SELECT ON TABLE fmr_mfa.enrollment_outcome"],
     ["SELECT ON TABLE fmr_mfa.security_generation","SELECT ON TABLE fmr_mfa.security_generation"],
     ["EXECUTE ON FUNCTION fmr_mfa.expire_enrollment_fixture(integer,boolean)","EXECUTE ON FUNCTION fmr_mfa.expire_enrollment_fixture(integer,boolean)"],
     ["EXECUTE ON FUNCTION fmr_mfa.cleanup_expired_enrollment(bytea,uuid,bytea)","EXECUTE ON FUNCTION fmr_mfa.cleanup_expired_enrollment(bytea,uuid,bytea)"],
     ["CREATE ON SCHEMA public","CREATE ON SCHEMA public"],
     ["CREATE ON DATABASE fleet_master_assignment_test","CREATE ON DATABASE fleet_master_assignment_test"]
    ];
    for(const [grantSpec,revokeSpec] of mutations){
     await admin.query("GRANT "+grantSpec+" TO fleet_master_enrollment_ci");
     try{
      await assert.rejects(begin(),/Enrollment outcome unavailable or uncertain/);
      assert.equal(await count(a),0);
     }finally{await admin.query("REVOKE "+revokeSpec+" FROM fleet_master_enrollment_ci");}
    }
    assert.ok(await begin(),"Clean privileges must restore legitimate challenge creation");
    console.log("ADM06D2B2_EXECUTOR_PRIVILEGE_DRIFT_DENIED "+mutations.length);
   }finally{await admin.end();}
  });
 });

 test("ADM06D2B2 durable enrollment receipts are exact and fail closed",async()=>{
  await withEnrollmentSubjects(async({prepare,executor,owner,runtime,issuer,clock,finish,count})=>{
   const a=await prepare(),b=await prepare();
   // Direct synthetic verifier output, separate from the browser witness.
   const key=require("node:crypto").generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({type:"spki",format:"der"});
   const args=[a.digest,a.version,a.id,a.challenge,a.credential,key,7];
   const query="SELECT fmr_mfa.reconcile_enrollment($1,$2,$3,$4,$5,$6,$7) ok";
   const reconcile=async(values=args)=>(await executor.query(query,values)).rows[0].ok;
   for(const pool of [runtime,issuer,clock])await assert.rejects(pool.query(query,args),e=>e.code==="42501");
   await assert.rejects(executor.query("SELECT * FROM fmr_mfa.enrollment_outcome"),e=>e.code==="42501");
   assert.equal(await reconcile(),false);
   const c=await executor.connect();
   try{
    await c.query("BEGIN");
    assert.equal((await c.query("SELECT fmr_mfa.finish_enrollment($1,$2,$3,$4,$5,$6,$7) ok",args)).rows[0].ok,true);
    await c.query("ROLLBACK");
   }finally{c.release(true);}
   assert.equal(await reconcile(),false);assert.equal(await count(a),0);
   assert.equal((await executor.query("SELECT fmr_mfa.finish_enrollment($1,$2,$3,$4,$5,$6,$7) ok",args)).rows[0].ok,true);
   assert.equal(await reconcile(),true);
   for(const patch of [[0,b.digest],[1,b.version],[2,b.id],[3,b.challenge],[4,b.credential],[5,Buffer.alloc(key.length)],[6,8]]){
    const bad=[...args];bad[patch[0]]=patch[1];assert.equal(await reconcile(bad),false);
   }
   assert.equal(await finish(a),false);assert.equal(await count(a),1);assert.equal(await count(b),0);
   await owner.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[a.member]);
   await owner.query("UPDATE public.organization_memberships SET role='admin' WHERE membership_id=$1",[a.member]);
   assert.equal(await reconcile(),false);
   console.log("ADM06D2B2_EXACT_RECEIPT_FENCING_VERIFIED");
  });
 });

 // SEC-05: actual source-row contention, not only a prearranged account lock.
 async function observeEnrollmentBlock(observer,blocker,blocked){
  for(let i=0;i<100;i++){
   const {rows:[row]}=await observer.query("SELECT $1::integer=ANY(pg_blocking_pids($2::integer)) blocked",[blocker,blocked]);
   if(row.blocked)return;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.fail("Expected observed PostgreSQL blocking");
 }
 const authorityCases=[
  ["account deactivation","ACCOUNT",async(c,a)=>c.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[a.user])],
  ["organization suspension","ORGANIZATION",async(c,a)=>c.query("UPDATE public.organizations SET status='suspended' WHERE organization_id=$1",[a.org])],
  ["session revocation","SESSION",async(c,a)=>c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='logout' WHERE token_digest=$1",[a.digest])],
  ["membership authority withdrawal","MEMBERSHIP",async(c,a)=>c.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[a.member])],
  ["credential creation and removal","CREDENTIAL",async(c,a)=>{
   const key=require("node:crypto").generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({type:"spki",format:"der"});
   await c.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key) VALUES($1,$2,$3)",[a.user,randomBytes(32),key]);
   await c.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[a.user]);
  }]
 ];
 for(const [label,marker,mutate] of authorityCases){
  test("ADM06D2B2 SEC05 concurrent "+label+" fences enrollment",{timeout:20000},async()=>{
   await withEnrollmentSubjects(async({prepare,owner,probe,executor,finish,count})=>{
    const a=await prepare(),peer=await prepare();
    const mutation=await (marker==="CREDENTIAL"?probe:owner).connect(),finalizer=await executor.connect();
    let pending;
    try{
     await mutation.query("BEGIN");
     await mutation.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
     await mutate(mutation,a);
     await finalizer.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
     const blocker=(await mutation.query("SELECT pg_backend_pid() pid")).rows[0].pid;
     const pid=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
     pending=finish(a,finalizer).then(value=>({value}),error=>({error}));
     await observeEnrollmentBlock(owner,blocker,pid);
     assert.equal(await finish(peer),true);
     await mutation.query("COMMIT");
     const outcome=await pending;
     if(outcome.error)throw outcome.error;
     assert.equal(outcome.value,false);assert.equal(await count(a),0);assert.equal(await count(peer),1);
     console.log("ADM06D2B2_SEC05_"+marker+"_FENCE_VERIFIED");
    }finally{
     await mutation.query("ROLLBACK").catch(()=>{});
     if(pending)await pending;
     mutation.release(true);finalizer.release(true);
    }
   });
  });
 }
 test("ADM06D2B2 SEC05 rolled back authority preserves enrollment",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,executor,finish,count})=>{
   const a=await prepare(),mutation=await owner.connect(),finalizer=await executor.connect();let pending;
   try{
    await mutation.query("BEGIN");
    await mutation.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[a.user]);
    await finalizer.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
    const blocker=(await mutation.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const pid=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    pending=finish(a,finalizer).then(value=>({value}),error=>({error}));
    await observeEnrollmentBlock(owner,blocker,pid);
    await mutation.query("ROLLBACK");
    const outcome=await pending;if(outcome.error)throw outcome.error;
    assert.equal(outcome.value,true);assert.equal(await count(a),1);
    console.log("ADM06D2B2_SEC05_AUTHORITY_ROLLBACK_VERIFIED");
   }finally{await mutation.query("ROLLBACK").catch(()=>{});if(pending)await pending;mutation.release(true);finalizer.release(true);}
  });
 });
 test("ADM06D2B2 SEC05 finalization first preserves ordering and fences later receipt",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,executor,finish,count,probe})=>{
   const a=await prepare(),finalizer=await executor.connect(),mutation=await owner.connect();let pending;
   try{
    await finalizer.query("BEGIN");
    const key=require("node:crypto").generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({type:"spki",format:"der"});
    const args=[a.digest,a.version,a.id,a.challenge,a.credential,key,7];
    assert.equal((await finalizer.query("SELECT fmr_mfa.finish_enrollment($1,$2,$3,$4,$5,$6,$7) ok",args)).rows[0].ok,true);
    await mutation.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
    const blocker=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const pid=(await mutation.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    pending=mutation.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[a.user]).then(value=>({value}),error=>({error}));
    await observeEnrollmentBlock(owner,blocker,pid);
    assert.equal(await count(a),0);
    await finalizer.query("COMMIT");
    const outcome=await pending;if(outcome.error)throw outcome.error;
    assert.equal(outcome.value.rowCount,1);assert.equal(await count(a),1);
    await owner.query("UPDATE public.users SET status='approved' WHERE id=$1",[a.user]);
    assert.equal((await executor.query("SELECT fmr_mfa.reconcile_enrollment($1,$2,$3,$4,$5,$6,$7) ok",args)).rows[0].ok,false);
    assert.equal(await finish(a),false);
    console.log("ADM06D2B2_SEC05_REVERSE_ORDER_VERIFIED");
   }finally{await finalizer.query("ROLLBACK").catch(()=>{});if(pending)await pending;finalizer.release(true);mutation.release(true);}
  });
 });
 test("ADM06D2B2 SEC05 bounded contention aborts without partial enrollment",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,executor,finish,count})=>{
   const a=await prepare(),peer=await prepare(),mutation=await owner.connect(),finalizer=await executor.connect();
   try{
    await mutation.query("BEGIN");
    await mutation.query("SELECT id FROM public.users WHERE id=$1 FOR UPDATE",[a.user]);
    await finalizer.query("SET lock_timeout='250ms'; SET statement_timeout='2s'");
    await assert.rejects(finish(a,finalizer),e=>e.code==="55P03");
    assert.equal(await count(a),0);assert.equal(await finish(peer),true);
    await mutation.query("ROLLBACK");
    assert.equal(await finish(a),true);assert.equal(await count(a),1);
    console.log("ADM06D2B2_SEC05_BOUNDED_CONTENTION_VERIFIED");
   }finally{await mutation.query("ROLLBACK").catch(()=>{});mutation.release(true);finalizer.release(true);}
  });
 });

 // The existing FK deliberately prohibits deleting a referenced membership.
 test("ADM06D2B2 SEC05 membership deletion respects session identity FK",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,finish,count})=>{
   const a=await prepare();
   await assert.rejects(owner.query("DELETE FROM public.organization_memberships WHERE membership_id=$1",[a.member]),e=>e.code==="23503"&&e.constraint==="session_membership_identity_fk");
   assert.equal(Number((await owner.query("SELECT count(*) n FROM public.organization_memberships WHERE membership_id=$1",[a.member])).rows[0].n),1);
   assert.equal(await count(a),0);
   assert.equal(await finish(a),true);
   assert.equal(await count(a),1);
   console.log("ADM06D2B2_SEC05_MEMBERSHIP_FK_VERIFIED");
  });
 });
 test("ADM06D2B2 SEC05 ordered disposable session and membership removal fences enrollment",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,executor,finish,count})=>{
   const a=await prepare(),peer=await prepare(),mutation=await owner.connect(),finalizer=await executor.connect();let pending;
   try{
    await mutation.query("BEGIN");
    await mutation.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
    // Synthetic fixture owner only: no physical connection termination or live lifecycle API.
    await mutation.query("SELECT id FROM public.users WHERE id=$1 FOR UPDATE",[a.user]);
    assert.equal((await mutation.query("DELETE FROM public.user_sessions WHERE user_id=$1 AND token_digest=$2",[a.user,a.digest])).rowCount,1);
    assert.equal((await mutation.query("DELETE FROM public.organization_memberships WHERE membership_id=$1 AND user_id=$2",[a.member,a.user])).rowCount,1);
    await finalizer.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
    const blocker=(await mutation.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const pid=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    pending=finish(a,finalizer).then(value=>({value}),error=>({error}));
    await observeEnrollmentBlock(owner,blocker,pid);
    assert.equal(await finish(peer),true);
    await mutation.query("COMMIT");
    const outcome=await pending;if(outcome.error)throw outcome.error;
    assert.equal(outcome.value,false);assert.equal(await count(a),0);assert.equal(await count(peer),1);
    assert.equal(Number((await owner.query("SELECT count(*) n FROM public.user_sessions WHERE token_digest=$1",[a.digest])).rows[0].n),0);
    assert.equal(Number((await owner.query("SELECT count(*) n FROM public.organization_memberships WHERE membership_id=$1",[a.member])).rows[0].n),0);
    console.log("ADM06D2B2_SEC05_MEMBERSHIP_ORDERED_REMOVAL_VERIFIED");
   }finally{await mutation.query("ROLLBACK").catch(()=>{});if(pending)await pending;mutation.release(true);finalizer.release(true);}
  });
 });

 test("ADM06D2B2 SEC03 trusted expiry cleanup and fresh issuance",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,subject,issue,begin,finish,count,clock,issuer,executor,runtime,probe})=>{
   const a=await prepare(),peer=await subject();
   const cleanup=(s,pool=issuer)=>pool.query("SELECT fmr_mfa.cleanup_expired_enrollment($1,$2,$3) ok",[s.digest,s.version,s.grant]).then(r=>r.rows[0].ok);
   for(const pool of [runtime,executor,clock,probe])await assert.rejects(cleanup(a,pool),e=>e.code==="42501");
   assert.equal(await cleanup(a),false);
   assert.equal(await issue({...a,grant:randomBytes(32)}),false);
   assert.equal((await clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,false) ok",[a.user])).rows[0].ok,true);
   assert.equal((await clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,false) ok",[a.user])).rows[0].ok,false);
   assert.equal(await cleanup({...peer,grant:a.grant}),false);
   assert.equal(await cleanup({...a,grant:randomBytes(32)}),false);
   assert.equal(await cleanup(a),true);
   assert.equal(await cleanup(a),false);
   assert.equal(await issue(a),false);
   assert.equal(await issue({...peer,grant:a.grant}),false);
   const fresh={...a,grant:randomBytes(32),id:randomUUID(),challenge:randomBytes(32),credential:randomBytes(32)};
   assert.equal(await issue(fresh),true);
   assert.equal(await cleanup(a),false);
   assert.equal(await begin(a),false);
   assert.equal(await begin(fresh),true);
   assert.equal(await finish(a),false);
   assert.equal(await finish(fresh),true);
   assert.equal(await count(a),1);
   assert.equal(await issue({...fresh,grant:randomBytes(32)}),false);
   assert.equal(await cleanup(fresh),false);
   console.log("ADM06D2B2_SEC03_FRESH_GRANT_REPLAY_FENCE_VERIFIED");
  });
 });
 test("ADM06D2B2 SEC03 expiry cleanup serializes with finalization",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,owner,clock,issuer,executor,finish,count,issue,begin})=>{
   const a=await prepare(),peer=await prepare();
   const expire=()=>clock.query("SELECT fmr_mfa.expire_enrollment_fixture($1,true) ok",[a.user]).then(r=>r.rows[0].ok);
   assert.equal(await expire(),true);assert.equal(await expire(),false);
   const cleaner=await issuer.connect(),finalizer=await executor.connect();let pending;
   try{
    await cleaner.query("BEGIN");
    await cleaner.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
    assert.equal((await cleaner.query("SELECT fmr_mfa.cleanup_expired_enrollment($1,$2,$3) ok",[a.digest,a.version,a.grant])).rows[0].ok,true);
    await finalizer.query("SET lock_timeout='5s'; SET statement_timeout='8s'");
    const blocker=(await cleaner.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const pid=(await finalizer.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    pending=finish(a,finalizer).then(value=>({value}),error=>({error}));
    await observeEnrollmentBlock(owner,blocker,pid);
    assert.equal(await finish(peer),true);
    await cleaner.query("COMMIT");
    const outcome=await pending;if(outcome.error)throw outcome.error;
    assert.equal(outcome.value,false);assert.equal(await count(a),0);assert.equal(await count(peer),1);
    const fresh={...a,grant:randomBytes(32),id:randomUUID(),challenge:randomBytes(32)};
    assert.equal(await issue(fresh),true);assert.equal(await begin(fresh),true);assert.equal(await finish(fresh),true);
    console.log("ADM06D2B2_SEC03_CONCURRENT_CLEANUP_VERIFIED");
   }finally{await cleaner.query("ROLLBACK").catch(()=>{});if(pending)await pending;cleaner.release(true);finalizer.release(true);}
  });
 });
 test("ADM06D2B2 SEC03 retained tombstones and receipts remain private",{timeout:20000},async()=>{
  await withEnrollmentSubjects(async({prepare,finish,issuer,executor,runtime,clock,probe,issue,count})=>{
   const a=await prepare();assert.equal(await finish(a),true);
   for(const pool of [issuer,executor,runtime,clock,probe]){
    for(const table of ["enrollment_grant_use","enrollment_outcome"]){
     await assert.rejects(pool.query("SELECT * FROM fmr_mfa."+table),e=>e.code==="42501");
     await assert.rejects(pool.query("DELETE FROM fmr_mfa."+table),e=>e.code==="42501");
    }
   }
   assert.equal(await issue({...a,grant:randomBytes(32)}),false);assert.equal(await count(a),1);
   console.log("ADM06D2B2_SEC03_RETENTION_BOUNDARY_VERIFIED");
  });
 });

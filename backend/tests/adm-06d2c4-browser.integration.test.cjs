"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {randomUUID,randomBytes,createHash,X509Certificate}=require("node:crypto");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D2C4_INTEGRATION!=="1")throw Error("Disposable completion tests only");
process.env.TENANT_ONLY_MODE="true";
const {createPrivilegedSessionService}=require("../src/modules/auth/privileged-session-service.cjs");
const {registrationOptions,verifyEnrollment}=require("../src/modules/auth/enrollment-registration.cjs");
const {createAdmissionIntegrationPool}=require("../src/modules/auth/admitted-credential-verifier.mts");
const {digestSessionCredential,generateSessionCredential}=require("../src/modules/auth/session-credential.js");
const {mkdtempSync,readFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os"),{join,resolve}=require("node:path");
const {execFileSync,spawn,fork}=require("node:child_process"),https=require("node:https"),express=require("express");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:3000,query_timeout:5000,max:2};
const pool=(user,password)=>new Pool({...config,user,password});
async function browser(fixture){
 const script=resolve(__dirname,"../../frontend/tests/browser/enrollment_workflow.py");
 await new Promise((ok,fail)=>{
  const child=spawn("python3",[script],{env:{...process.env,FMR_ENROLLMENT_BROWSER_FIXTURE:JSON.stringify(fixture)},stdio:["ignore","pipe","pipe"]});
  let out="",err="";child.stdout.on("data",v=>{out+=v});child.stderr.on("data",v=>{err+=v});
  const timer=setTimeout(()=>{child.kill("SIGKILL");fail(Error("Completion browser timeout"));},90000);
  child.once("error",e=>{clearTimeout(timer);fail(e);});
  child.once("close",code=>{
   clearTimeout(timer);
   const markers=out.split(/\r?\n/);
   if(code===0&&markers.includes("ADM06D2B2_CHROMIUM_REGISTRATION_PASSED")&&
    markers.includes("ADM06D2C4_BROWSER_COOKIE_STORE_VERIFIED"))ok();
   else fail(Error("Completion browser failed: "+err.slice(-1000)));
  });
 });
}
async function interruptAuthenticationWorker(input) {
  const child = fork(
    resolve(
      __dirname,
      "helpers/adm-06d2c4-process-loss-worker.cjs"
    ),
    [],
    {
      env: { ...process.env },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    }
  );

  const closed = new Promise(resolve => {
    child.once("close", (code, signal) => {
      resolve({ code, signal });
    });
  });

  let timer;

  try {
    const finalArgs = await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        reject(Error("Authentication worker boundary timeout"));
      }, 10000);

      child.once("error", reject);

      child.once("close", () => {
        reject(Error("Worker exited before boundary"));
      });

      child.once("message", message => {
        if (
          message?.type !== "boundary" ||
          !Array.isArray(message.finalArgs) ||
          message.finalArgs.length !== 10
        ) {
          return reject(Error("Invalid worker boundary"));
        }

        resolve(message.finalArgs);
      });

      child.send(input, error => {
        if (error) reject(error);
      });
    });

    assert.equal(child.kill("SIGKILL"), true);

    assert.deepEqual(await closed, {
      code: null,
      signal: "SIGKILL"
    });

    return finalArgs;

  } finally {
    clearTimeout(timer);

    if (
      child.exitCode === null &&
      child.signalCode === null
    ) {
      child.kill("SIGKILL");
      await closed;
    }
  }
}
// Explicit test-only reset between two process-loss fixture groups. Each ID
// was observed after a confirmed SIGKILL and verified database outcome.
// This is not a runtime lease reclamation mechanism.
async function resetTerminatedFixtureLeases(ids) {
 assert.equal(ids.length,2);
 assert.equal(new Set(ids).size,2);
 const admission=createAdmissionIntegrationPool();
 let client;
 try {
  client=await admission.connect();
  await client.query("BEGIN");
  assert.equal((await client.query("SELECT singleton FROM fmr_auth_admission.guard WHERE singleton=true FOR UPDATE")).rowCount,1);
  const actual=(await client.query("SELECT lease_id FROM fmr_auth_admission.leases")).rows.map(r=>r.lease_id);
  assert.deepEqual(actual.sort(),[...ids].sort());
  const removed=await client.query("DELETE FROM fmr_auth_admission.leases WHERE lease_id=ANY($1::uuid[])",[ids]);
  assert.equal(removed.rowCount,2);
  assert.equal((await client.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  assert.equal((await client.query("COMMIT")).command,"COMMIT");
 } catch(error) {
  if(client)try{await client.query("ROLLBACK");}catch{}
  throw error;
 } finally {
  if(client)client.release(true);
  await admission.end();
 }
}
async function exercise(mode, processState = null, driftAdmin = null){
 const processLoss=mode.startsWith("process-");
 const owner=pool("fleet_master_ci","ci_only_app_password"),probe=pool("fleet_master_mfa_probe","ci_only_mfa_probe");
 const issuer=pool("fleet_master_preauth_issuer_ci","ci_only_preauth_issuer"),claim=pool("fleet_master_preauth_claim_ci","ci_only_preauth_claim");
 const finalizer=pool("fleet_master_preauth_final_ci","ci_only_preauth_final"),recon=pool("fleet_master_preauth_recon_ci","ci_only_preauth_recon"),admission=createAdmissionIntegrationPool();
 const dir=mkdtempSync(join(tmpdir(),"fmr-completion-"));
 let server,attempt,registration,result,user,org,member,finalCalls=0,reconCalls=0,reconQueries=0,finalArgs,priorSession,priorId,unrelatedId,priorSnapshot,unrelatedSnapshot;
 const rotating=mode.startsWith("rotation-")||mode.startsWith("process-rotation-");
 const lostAck=["committed","rollback","unavailable","mismatch","rotation-committed","rotation-rollback","drift-reconciliation"].includes(mode);
 const wrapper={connect:async()=>{
  const c=await finalizer.connect();
  return {query:async(sql,args)=>{
   if(sql.startsWith("SELECT fmr_mfa.finalize_preauth")){finalCalls++;finalArgs=args;}
   if(sql==="COMMIT"&&lostAck){
    await c.query(mode==="rollback"||mode==="rotation-rollback"?"ROLLBACK":"COMMIT");
    throw Error("Synthetic acknowledgement lost");
   }
   return c.query(sql,args);
  },release:destroy=>c.release(destroy)};
 }};
 const reconWrapper={connect:async()=>{
  reconCalls++;
  if(mode==="unavailable")throw Error("Synthetic reconciliation unavailable");
  const c=await recon.connect();
  return {query:async(sql,args)=>{
   if(sql.startsWith("SELECT fmr_mfa.reconcile_preauth")){reconQueries++;if(mode==="mismatch")args=[...args.slice(0,8),randomUUID(),args[9]];}
   return c.query(sql,args);
  },release:destroy=>c.release(destroy)};
 }};
 const success=["normal","committed","concurrent","rotation-normal","rotation-committed"].includes(mode);
 const persisted = ![
 "rollback",
 "rotation-rollback",
 "rotation-logout",
 "process-before",
 "process-rotation-before",
 "drift-finalizer"
].includes(mode);
 try{
  const initialLeases = (
 await admission.query(
  "SELECT lease_id FROM fmr_auth_admission.leases"
 )
).rows.map(row => row.lease_id);

assert.equal(
 initialLeases.length,
 processLoss ? processState.expectedLeases : 0
);

if (initialLeases.length === 0) {
 await admission.query(
  "DELETE FROM fmr_auth_admission.buckets"
 );

 await admission.query(
  "UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL"
 );
}
  const tag=randomUUID(),email=tag+"@example.invalid",password="synthetic-"+tag,hash=await bcrypt.hash(password,10);
  user=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[email,hash])).rows[0].id;
  org=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Completion fixture',$1,'active') RETURNING organization_id",[tag])).rows[0].organization_id;
  member=(await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3) RETURNING membership_id",[org,user,randomUUID()])).rows[0].membership_id;
  if(rotating){
   priorSession={credential:generateSessionCredential(),version:randomUUID()};
   priorId=randomUUID();unrelatedId=randomUUID();
   const insert="WITH tick AS MATERIALIZED(SELECT clock_timestamp() t) INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at) SELECT $1,$2,$3,$4,'opaque_v1',$5,$6,t,t,t+interval '8 hours' FROM tick";
   await owner.query(insert,[priorId,user,org,member,digestSessionCredential(priorSession.credential),priorSession.version]);
   await owner.query(insert,[unrelatedId,user,org,member,randomBytes(32),randomUUID()]);
   if(processLoss){
    const snapshots=(await owner.query("SELECT id,session_version,token_digest,organization_id,membership_id,credential_kind,revoked_at,revocation_reason,created_at,last_activity_at,expires_at,expires_at=created_at+interval '8 hours' lifetime FROM public.user_sessions WHERE user_id=$1",[user])).rows;
    assert.equal(snapshots.length,2);
    priorSnapshot=snapshots.find(r=>r.id===priorId);
    unrelatedSnapshot=snapshots.find(r=>r.id===unrelatedId);
    assert.ok(priorSnapshot&&unrelatedSnapshot);
   }
  }
  const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],{stdio:"ignore"});
  const cert=readFileSync(certPath),pin=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
  const app=express();app.disable("x-powered-by");app.use(express.json({limit:"16kb",inflate:false}));
  server=https.createServer({key:readFileSync(keyPath),cert},app);
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const origin="https://localhost:"+server.address().port;
  const enroll=await registrationOptions({origin,userHandle:randomBytes(32),userName:email});
  const serviceConfig={
 origin,
 issuerPool: issuer,
 claimPool: claim,
 admissionPool: admission,
 admissionKey: processLoss
  ? processState.key
  : randomBytes(32),
 finalizerPool: wrapper,
 reconciliationPool: reconWrapper
};
  let service=await createPrivilegedSessionService(serviceConfig),freshInstanceDenied=false;
  const allowed=req=>req.secure&&req.headers["x-fmr-request"]==="1";
  app.get("/",(_req,res)=>res.type("html").send("<!doctype html><title>Disposable completion</title>"));
  app.post("/finish",async(req,res)=>{
   if(!allowed(req)||req.headers.origin!==origin||registration)return res.sendStatus(403);
   try{
    const v=await verifyEnrollment({response:req.body,expectedChallengeDigest:enroll.challengeDigest,origin});
    if(!v)return res.sendStatus(403);
    await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,$4)",[user,v.credentialId,v.spki,v.counter]);
    registration=v;return res.sendStatus(204);
   }catch{return res.sendStatus(503);}
  });
  app.get("/assertion-options",async(req,res)=>{
   if(!allowed(req)||!registration||attempt)return res.sendStatus(403);
   attempt=await service.begin({email,password,organizationId:String(org)},req,priorSession??null);
   if(attempt.status!==200)return res.sendStatus(403);
   if(mode==="rotation-logout")await owner.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=$1",[priorId]);
   return res.json(attempt.publicKey);
  });
  app.post("/assertion-verify",async(req,res)=>{
   if(!allowed(req)||req.headers.origin!==origin||attempt?.status!==200)return res.sendStatus(403);
   if (processLoss && !result) {
 finalArgs = await interruptAuthenticationWorker({
  mode: mode.endsWith("-before") ? "before" : "after",
  origin,
  admissionKey: serviceConfig.admissionKey,
  attempt,
  assertion: req.body
 });

 finalCalls++;

 const lock = await owner.query(
  "SELECT id FROM public.users WHERE id=$1 FOR UPDATE",
  [user]
 );

 assert.equal(lock.rowCount, 1);

 result = { status: 503 };

 service = await createPrivilegedSessionService(
  serviceConfig
 );

 return res.sendStatus(503);
}
   const outcome=await service.finish(attempt,req.body,req);
   if(mode==="concurrent"&&outcome.status===401)return res.sendStatus(403);
  if (result) {
 assert.equal(outcome.status, 401);

 if (mode === "unavailable" || mode.startsWith("drift-") || processLoss) {
  freshInstanceDenied = true;
 }

 return res.sendStatus(403);
}
result = outcome;
   // A new service instance has no in-memory session credential from the
   // committed but undelivered outcome. This is not a real process crash.
   if(mode==='unavailable')service=await createPrivilegedSessionService(serviceConfig);
   if(outcome.status!==200)return res.sendStatus(outcome.status===503?503:403);
   // Test-only cookie; no application authorization consumer or route.
   res.cookie("__Host-fmr-c4",outcome.credential,{secure:true,httpOnly:true,sameSite:"strict",path:"/"});
   return res.sendStatus(204);
  });
  app.get("/session-witness",(req,res)=>{
   if(!allowed(req))return res.sendStatus(403);
   const cookies=(req.headers.cookie??"").split(/;\s*/).filter(c=>c.startsWith("__Host-fmr-c4="));
   // Independent observed delivery check before replay: an unexpected cookie
   // must fail the browser witness, not masquerade as ordinary denial.
   if(result?.status!==200)return res.sendStatus(cookies.length===0?403:409);
   const expected="__Host-fmr-c4="+result.credential;
   return res.sendStatus(cookies.length===1&&cookies[0]===expected?204:403);
  });
  await browser({origin,pin,options:enroll.options,completion:{status:success?204:mode==="rotation-logout"?403:503,cookie:success,concurrent:mode==="concurrent"}});
  assert.equal(finalCalls,mode==="drift-finalizer"?0:1);assert.equal(reconCalls,lostAck?1:0);
  assert.equal(reconQueries,lostAck&&mode!=="unavailable"&&mode!=="drift-reconciliation"?1:0);
  if(mode.startsWith("drift-"))assert.equal(freshInstanceDenied,true);
  assert.equal(result.status,success?200:mode==="rotation-logout"?401:503);
  if(success)assert.equal(result.outcome,lostAck?"reconciled":"committed");
  else assert.deepEqual(result,{status:mode==="rotation-logout"?401:503});
  if(mode==='unavailable'){assert.equal(freshInstanceDenied,true);console.log('ADM06D2C4_FRESH_INSTANCE_REPLAY_DENIED_VERIFIED');}
  if (processLoss) {
 assert.equal(freshInstanceDenied, true);
}
  const allRows=(await owner.query("SELECT id,session_version,token_digest,organization_id,membership_id,credential_kind,revoked_at,revocation_reason,created_at,last_activity_at,expires_at,expires_at=created_at+interval '8 hours' lifetime FROM public.user_sessions WHERE user_id=$1",[user])).rows;
  const rows=allRows.filter(r=>r.id!==priorId&&r.id!==unrelatedId);
  assert.equal(rows.length,persisted?1:0);
  assert.equal(allRows.length,rows.length+(rotating?2:0));
  if(rotating){
   const previous=allRows.find(r=>r.id===priorId),unrelated=allRows.find(r=>r.id===unrelatedId);
   assert.equal(unrelated.revoked_at,null);
   if(persisted){assert.equal(previous.revocation_reason,"session_rotated");assert.equal(previous.revoked_at.getTime(),rows[0].created_at.getTime());}
   else if(mode==="rotation-logout")assert.equal(previous.revocation_reason,"user_logout");
   else assert.equal(previous.revoked_at,null);
   if(processLoss){
    assert.deepEqual(unrelated,unrelatedSnapshot);
    assert.deepEqual(previous,persisted?{
     ...priorSnapshot,revoked_at:rows[0].created_at,revocation_reason:"session_rotated"
    }:priorSnapshot);
   }
  }
  if(persisted){
   assert.equal(rows[0].id,finalArgs[7]);assert.equal(rows[0].session_version,finalArgs[8]);assert.deepEqual(rows[0].token_digest,finalArgs[9]);
   assert.equal(String(rows[0].organization_id),String(org));assert.equal(String(rows[0].membership_id),String(member));
   assert.equal(rows[0].credential_kind,"opaque_v1");assert.equal(rows[0].lifetime,true);assert.equal(rows[0].revoked_at,null);
   if(success)assert.deepEqual(digestSessionCredential(result.credential),rows[0].token_digest);
  }
  const stored=(await probe.query("SELECT sign_count FROM fmr_mfa.credential WHERE user_id=$1",[user])).rows[0];
  assert.equal(Number(stored.sign_count),persisted?finalArgs[6]:registration.counter);
  // Independent read-only witness of exact receipt, live assurance and counter.
  if(mode==="drift-finalizer"){
   assert.ok(driftAdmin);
   const {rows:[state]}=await driftAdmin.query(
    "SELECT claimed_at IS NOT NULL claimed, consumed_at IS NULL unconsumed,"+
    "(SELECT count(*)::int FROM fmr_mfa.preauth_completion_receipt WHERE operation_id=$1) receipts,"+
    "(SELECT count(*)::int FROM fmr_mfa.preauth_session_assurance WHERE operation_id=$1) assurances "+
    "FROM fmr_mfa.preauth_operation WHERE operation_id=$1",[attempt.operationId]);
   assert.deepEqual(state,{claimed:true,unconsumed:true,receipts:0,assurances:0});
  }else{
  const c=await recon.connect();
  try{
   await c.query("BEGIN READ ONLY");
   const q="SELECT fmr_mfa.reconcile_preauth($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS confirmed";
   assert.equal((await c.query(q,finalArgs)).rows[0].confirmed,persisted);
   assert.equal((await c.query(q,[...finalArgs.slice(0,8),randomUUID(),finalArgs[9]])).rows[0].confirmed,false);
   await c.query("COMMIT");
  }finally{c.release(true);}
  }
  const remainingLeases = (
 await admission.query(
  "SELECT lease_id FROM fmr_auth_admission.leases"
 )
).rows.map(row => row.lease_id);

assert.equal(
 remainingLeases.length,
 initialLeases.length + (processLoss ? 1 : 0)
);

for (const id of initialLeases) {
 assert.ok(remainingLeases.includes(id));
}
if(processLoss){
 const added=remainingLeases.filter(id=>!initialLeases.includes(id));
 assert.equal(added.length,1);
 return added[0];
}
 }finally{
  if(server?.listening)await new Promise(ok=>server.close(ok));
  rmSync(dir,{recursive:true,force:true});
  // Committed receipt/session fixtures are retained for this disposable DB
  // lifetime, as required by the replay fence; this suite runs last.
  await Promise.all([owner.end(),probe.end(),issuer.end(),claim.end(),finalizer.end(),recon.end(),admission.end()]);
 }
}
test("ADM06D2C4 Chromium assertion commits exact session and test-only HttpOnly cookie",{timeout:120000},async()=>{
 await exercise("normal");console.log("ADM06D2C4_BROWSER_SESSION_VERIFIED");
});
test("ADM06D2C4 Chromium assertion reconciles one committed acknowledgement loss",{timeout:120000},async()=>{
 await exercise("committed");console.log("ADM06D2C4_BROWSER_RECONCILIATION_VERIFIED");
});
test("ADM06D2C4 rolled back, unavailable and mismatched completion never deliver a cookie",{timeout:330000},async()=>{
 for(const mode of ["rollback","unavailable","mismatch"])await exercise(mode);
 console.log("ADM06D2C4_BROWSER_UNCERTAINTY_DENIED_VERIFIED");
});

test("ADM06D2C4 concurrent duplicate browser submission produces exactly one session",{timeout:120000},async()=>{
 await exercise("concurrent");console.log("ADM06D2C4_BROWSER_SINGLE_SESSION_VERIFIED");
});

test("ADM06D2C4 browser rotation binds the exact prior session and reconciles committed revocation",{timeout:230000},async()=>{
 for(const mode of ["rotation-normal","rotation-committed"])await exercise(mode);
 console.log("ADM06D2C4_BROWSER_ROTATION_VERIFIED");
});
test("ADM06D2C4 rotation rollback and prior logout preserve unrelated sessions",{timeout:230000},async()=>{
 for(const mode of ["rotation-rollback","rotation-logout"])await exercise(mode);
 console.log("ADM06D2C4_BROWSER_ROTATION_ROLLBACK_LOGOUT_VERIFIED");
});
test("ADM06D2C4 finalizer and reconciler reject unexpected executable routines",{timeout:350000},async()=>{
 const admin=pool("postgres","ci_only_bootstrap_password");
 const routine="fmr_mfa.preauth_claim_identity(uuid,bytea)";
 try{
  const {rows:[identity]}=await admin.query("SELECT current_database() db,session_user role");
  assert.deepEqual(identity,{db:"fleet_master_assignment_test",role:"postgres"});
  for(const [role,mode] of [
   ["fleet_master_preauth_final_ci","drift-finalizer"],
   ["fleet_master_preauth_recon_ci","drift-reconciliation"]
  ]){
   const canExecute=async()=>(await admin.query("SELECT has_function_privilege($1::name,$2::text,'EXECUTE') AS allowed",[role,routine])).rows[0].allowed;
   assert.equal(await canExecute(),false);
   await admin.query("GRANT EXECUTE ON FUNCTION "+routine+" TO "+role);
   try{
    assert.equal(await canExecute(),true);
    await exercise(mode,null,admin);
   }finally{
    await admin.query("REVOKE EXECUTE ON FUNCTION "+routine+" FROM "+role);
    assert.equal(await canExecute(),false);
   }
  }
  // Genuine committed acknowledgement loss positively exercises both runtime
  // capability checks again after removing the disposable privilege mutations.
  await exercise("committed");
  console.log("ADM06D2C4_RUNTIME_ROUTINE_DRIFT_DENIED_VERIFIED");
 }finally{await admin.end();}
});
test(
 "ADM06D2C4 authentication worker loss before and after commit, including rotation",
 { timeout: 460000 },
 async () => {
  const key = randomBytes(32);

  const before = await exercise("process-before", {
   key,
   expectedLeases: 0
  });

  const after = await exercise("process-after", {
   key,
   expectedLeases: 1
  });

  // The admission cap is four; reset only the two already-verified dead
  // worker fixture leases so both rotation replays exercise the claim path.
  await resetTerminatedFixtureLeases([before,after]);

  const rotationKey=randomBytes(32);
  const rotationBefore=await exercise("process-rotation-before", {
   key:rotationKey,
   expectedLeases:0
  });
  const rotationAfter=await exercise("process-rotation-after", {
   key:rotationKey,
   expectedLeases:1
  });

  // Both worker exits and their database outcomes were independently
  // verified above. Release only their exact disposable fixture lease IDs,
  // permitting the following C5 browser test to establish a fresh key.
  await resetTerminatedFixtureLeases([rotationBefore,rotationAfter]);
  console.log("ADM06D2C4_ROTATION_PROCESS_LOSS_VERIFIED");
  console.log("ADM06D2C4_AUTH_PROCESS_LOSS_VERIFIED");
  console.log("ADM06D2C4_BROWSER_COOKIE_STORE_VERIFIED");
 }
);

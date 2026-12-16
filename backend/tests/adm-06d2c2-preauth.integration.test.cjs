"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {randomUUID,randomBytes,generateKeyPairSync,createHash}=require("node:crypto");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
const {createAdmissionIntegrationPool}=require("../src/modules/auth/admitted-credential-verifier.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D1_INTEGRATION!=="1"||process.env.RUN_ADM06D2C2_INTEGRATION!=="1")throw Error("Disposable preauth only");
process.env.TENANT_ONLY_MODE="true";
const {createPreauthService}=require("../src/modules/auth/preauth-service.cjs");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:3000};
const digest=(domain,value)=>createHash("sha256").update("fmr-preauth-v1:"+domain+"\0","ascii").update(value,"ascii").digest();
test("ADM06D2C2 initial PostgreSQL password, tenant, capability and single-claim witnesses",{timeout:90000},async()=>{
 const owner=new Pool({...config,user:"fleet_master_ci",password:"ci_only_app_password"});
 const probe=new Pool({...config,user:"fleet_master_mfa_probe",password:"ci_only_mfa_probe"});
 const runtime=new Pool({...config,user:"fleet_master_runtime",password:"ci_only_runtime_password"});
 const issuer=new Pool({...config,user:"fleet_master_preauth_issuer_ci",password:"ci_only_preauth_issuer"});
 const claim=new Pool({...config,user:"fleet_master_preauth_claim_ci",password:"ci_only_preauth_claim"});
 const admission=createAdmissionIntegrationPool(),key=randomBytes(32);
 let uid,org,peer;
 try{
  // Independent sequential disposable suite; reset only synthetic admission fixtures.
  await admission.query("DELETE FROM fmr_auth_admission.leases");
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  await admission.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
  const tag=randomUUID(),email=tag+"@example.invalid",password="synthetic-"+tag,hash=await bcrypt.hash(password,10);
  uid=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[email,hash])).rows[0].id;
  org=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Preauth fixture',$1,'active') RETURNING organization_id",[tag])).rows[0].organization_id;
  peer=(await owner.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Peer preauth fixture',$1,'active') RETURNING organization_id",[randomUUID()])).rows[0].organization_id;
  await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[org,uid,randomUUID()]);
  const id=randomBytes(32),spki=generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey.export({format:"der",type:"spki"});
  await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,1)",[uid,id,spki]);
  for(const p of [runtime,claim])await assert.rejects(p.query("SELECT * FROM fmr_mfa.preauth_password_snapshot($1)",[email]),e=>e.code==="42501");
  for(const p of [runtime,issuer,claim])await assert.rejects(p.query("SELECT * FROM fmr_mfa.preauth_operation"),e=>e.code==="42501");
  await assert.rejects(issuer.query("SELECT * FROM fmr_mfa.claim_preauth($1,$2,$3)",[randomUUID(),randomBytes(32),randomBytes(32)]),e=>e.code==="42501");
  console.log("ADM06D2C2_CAPABILITY_BOUNDARY_VERIFIED");
  const service=await createPreauthService({issuerPool:issuer,claimPool:claim,admissionPool:admission,admissionKey:key});
  const req={socket:{remoteAddress:"192.0.2.21"}},input={email,password,organizationId:String(org)};
  assert.equal((await service.begin({...input,password:"incorrect"},req)).status,401);
  assert.equal((await service.begin({...input,organizationId:String(peer)},req)).status,401);
  // No privileged challenge for an unknown account, malformed input, absent
  // credential, disabled credential or an ineligible membership.
  assert.deepEqual(await service.begin({...input,email:randomUUID()+"@example.invalid"},req),{status:401});
  assert.deepEqual(await service.begin({...input,organizationId:"0"},req),{status:401});
  await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[uid]);
  assert.deepEqual(await service.begin(input,req),{status:401});
  await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,1)",[uid,id,spki]);
  await probe.query("UPDATE fmr_mfa.credential SET disabled=true WHERE user_id=$1",[uid]);
  assert.deepEqual(await service.begin(input,req),{status:401});
  await probe.query("UPDATE fmr_mfa.credential SET disabled=false WHERE user_id=$1",[uid]);
  // Reset synthetic buckets between independent denial witnesses.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  await owner.query("UPDATE public.organization_memberships SET role='Driver' WHERE user_id=$1 AND organization_id=$2",[uid,org]);
  assert.deepEqual(await service.begin(input,req),{status:401});
  await owner.query("UPDATE public.organization_memberships SET status='pending',role=NULL WHERE user_id=$1 AND organization_id=$2",[uid,org]);
  assert.deepEqual(await service.begin(input,req),{status:401});
  await owner.query("UPDATE public.organization_memberships SET status='approved',role='admin' WHERE user_id=$1 AND organization_id=$2",[uid,org]);
  assert.equal((await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[uid])).rows[0].n,0);
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  console.log("ADM06D2C2_INELIGIBLE_AUTHORITY_DENIED_VERIFIED");
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  // Trusted CI issuer exercises stale/future database timestamps before normal issuance.
  const snap=(await issuer.query("SELECT * FROM fmr_mfa.preauth_password_snapshot($1)",[email])).rows[0];
  for(const delta of ["-121 seconds","1 day"]){
   const time=(await issuer.query("SELECT (clock_timestamp()+$1::interval)::text t",[delta])).rows[0].t;
   const rejected=await issuer.query("SELECT * FROM fmr_mfa.issue_preauth($1,$2,$3,$4,$5,$6,$7,$8)",[uid,org,snap.account_generation,snap.password_hash,randomUUID(),randomBytes(32),randomBytes(32),time]);
   assert.equal(rejected.rowCount,0);
  }
  console.log("ADM06D2C2_STALE_FUTURE_ISSUANCE_DENIED_VERIFIED");
  // begin captures validated primitives before its first await; mutating the
  // caller-owned object immediately after invocation must not change authority.
  const mutableInput={...input};
  const pendingCandidate=service.begin(mutableInput,req);
  Object.assign(mutableInput,{email:"changed@example.invalid",password:"incorrect-password",organizationId:String(peer)});
  const candidate=await pendingCandidate;assert.equal(candidate.status,200);
  assert.equal(candidate.publicKey.allowCredentials[0].id,id.toString("base64url"));
  console.log("ADM06D2C2_INPUT_SNAPSHOT_VERIFIED");
  assert.equal(candidate.publicKey.allowCredentials[0].id,id.toString("base64url"));
  assert.notEqual(candidate.preauthCredential,candidate.publicKey.challenge);
  const before=await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[uid]);assert.equal(before.rows[0].n,0);
  console.log("ADM06D2C2_PASSWORD_TENANT_NO_SESSION_VERIFIED");
  // Reset only the synthetic rate-limit buckets to isolate concurrent claim witness.
  // Do not remove any lease or preauth tombstone during the witness.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  let calls=0;
  const witness=async snapshot=>{
   calls++;
   assert.deepEqual(snapshot.challengeDigest,digest("challenge",candidate.publicKey.challenge));
   assert.deepEqual(snapshot.credentialId,id);assert.deepEqual(snapshot.publicKey,spki);
   assert.equal(snapshot.signCount,"1");
   assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n>=1,true);
  };
  const wrong=await service.withClaim({...candidate,preauthCredential:randomBytes(32).toString("base64url")},req,witness);assert.equal(wrong.status,401);
  const attempts=await Promise.all([service.withClaim(candidate,req,witness),service.withClaim(candidate,req,witness)]);
  assert.equal(attempts.filter(x=>x.status===204).length,1);assert.equal(calls,1);
  assert.equal((await service.withClaim(candidate,req,witness)).status,401);
  assert.equal((await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[uid])).rows[0].n,0);
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  console.log("ADM06D2C2_ATOMIC_CLAIM_REPLAY_VERIFIED");
  // One outstanding operation per account, including a consumed operation.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  assert.equal((await service.begin(input,req)).status,401);
  // Independent synthetic subjects avoid waiting for expiry or modifying tombstones.
  for(const scenario of ["password-aba","credential-aba","callback-failure"]){
   const t=randomUUID(),mail=t+"@example.invalid",pw="synthetic-"+t,h=await bcrypt.hash(pw,10);
   const subject=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[mail,h])).rows[0].id;
   try{
    await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[org,subject,randomUUID()]);
    await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,1)",[subject,randomBytes(32),spki]);
    await admission.query("DELETE FROM fmr_auth_admission.buckets");
    const attempt=await service.begin({email:mail,password:pw,organizationId:String(org)},req);
    assert.equal(attempt.status,200,scenario);
    if(scenario==="password-aba"){
     const changed=await bcrypt.hash("changed-"+t,10);
     await owner.query("UPDATE public.users SET password=$1 WHERE id=$2",[changed,subject]);
     await owner.query("UPDATE public.users SET password=$1 WHERE id=$2",[h,subject]);
    }else if(scenario==="credential-aba"){
     await probe.query("UPDATE fmr_mfa.credential SET disabled=true WHERE user_id=$1",[subject]);
     await probe.query("UPDATE fmr_mfa.credential SET disabled=false WHERE user_id=$1",[subject]);
    }
    let invoked=0;
    const callback=async()=>{invoked++;throw Error("synthetic verifier failure");};
    const outcome=await service.withClaim(attempt,req,callback);
    assert.equal(outcome.status,scenario==="callback-failure"?503:401,scenario);
    assert.equal(invoked,scenario==="callback-failure"?1:0,scenario);
    assert.equal((await service.withClaim(attempt,req,callback)).status,401,scenario);
    assert.equal(invoked,scenario==="callback-failure"?1:0,scenario);
    assert.equal((await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[subject])).rows[0].n,0);
    assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
   }finally{
    await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[subject]);
    await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[subject]);
    await owner.query("DELETE FROM public.users WHERE id=$1",[subject]);
   }
  }
  console.log("ADM06D2C2_AUTHORITY_ABA_CALLBACK_FAILURE_VERIFIED");
  // Invalid assertions share the same IP bucket as ordinary password attempts.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  let invalidCallbacks=0;
  const inert=async()=>{invalidCallbacks++;};
  for(let i=0;i<20;i++){
   const invalid=i%2===0?{operationId:randomUUID(),preauthCredential:randomBytes(32).toString("base64url")}:{operationId:"malformed"};
   assert.equal((await service.withClaim(invalid,req,inert)).status,401);
  }
  assert.equal((await service.withClaim({operationId:randomUUID(),preauthCredential:randomBytes(32).toString("base64url")},req,inert)).status,429);
  assert.equal((await service.begin(input,req)).status,429);
  assert.equal(invalidCallbacks,0);
  assert.deepEqual((await admission.query("SELECT kind,attempts FROM fmr_auth_admission.buckets ORDER BY kind")).rows,[{kind:"ip",attempts:20}]);
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  // Exercise one-time account charging and the shared four-lease ceiling.
  await admission.query("DELETE FROM fmr_auth_admission.buckets");
  const {createAdmission}=require("../src/modules/auth/shared-auth-admission.mts");
  const acquire=createAdmission({pool:admission,key});
  const leases=[];
  try{
   for(let i=0;i<4;i++){
    const lease=await acquire({operation:"assertion",email:undefined,sourceIp:"192.0.2.22"});
    assert.equal(lease.status,200);leases.push(lease);
   }
   assert.equal((await acquire({operation:"login",email,sourceIp:"192.0.2.22"})).status,503);
   assert.equal((await leases[0].chargeAccount(email)).status,200);
   assert.equal((await leases[0].chargeAccount(email)).status,503);
   assert.deepEqual((await admission.query("SELECT kind,attempts FROM fmr_auth_admission.buckets ORDER BY kind")).rows,[{kind:"account",attempts:1},{kind:"ip",attempts:4}]);
   for(const lease of leases.slice(1))assert.equal((await lease.chargeAccount(email)).status,200);
  }finally{await Promise.all(leases.map(lease=>lease.release()));}
  const fifth=await acquire({operation:"assertion",email:undefined,sourceIp:"192.0.2.22"});
  assert.equal(fifth.status,200);
  try{assert.equal((await fifth.chargeAccount(email)).status,200);}finally{await fifth.release();}
  const sixth=await acquire({operation:"assertion",email:undefined,sourceIp:"192.0.2.22"});
  assert.equal(sixth.status,200);
  try{assert.equal((await sixth.chargeAccount(email)).status,429);}finally{await sixth.release();}
  assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,0);
  console.log("ADM06D2C2_SHARED_ASSERTION_ADMISSION_VERIFIED");
  // Simulate a lost response AFTER PostgreSQL really commits. No retry or
  // callback may turn an unknown outcome into authorization.
  function loseCommit(pool,match){
   let injected=0,matched=0;
   return {get injected(){return injected;},get matched(){return matched;},connect:async()=>{
    const client=await pool.connect();let armed=false;
    return {release:destroy=>client.release(destroy),query:async(sql,args)=>{
     const result=await client.query(sql,args);
     if(match(sql)){armed=true;matched++;}
     if(sql==="COMMIT"&&armed&&injected===0){injected++;throw Error("synthetic lost commit acknowledgment");}
     return result;
    }};
   }};
  }
  for(const scenario of ["issue-ack","claim-ack","admission-ack","release-ack"]){
   const t=randomUUID(),mail=t+"@example.invalid",pw="synthetic-"+t,h=await bcrypt.hash(pw,10);
   const subject=(await owner.query("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[mail,h])).rows[0].id;
   try{
    await owner.query("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3)",[org,subject,randomUUID()]);
    await probe.query("INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,$3,1)",[subject,randomBytes(32),spki]);
    await admission.query("DELETE FROM fmr_auth_admission.buckets");
    const brokenIssuer=loseCommit(issuer,sql=>sql.includes("SELECT * FROM fmr_mfa.issue_preauth("));
    const brokenClaim=loseCommit(claim,sql=>sql.includes("SELECT * FROM fmr_mfa.claim_preauth("));
    const brokenAdmission=loseCommit(admission,sql=>sql.includes(scenario==="release-ack"?"DELETE FROM fmr_auth_admission.leases WHERE lease_id":"INSERT INTO fmr_auth_admission.leases("));
    const faultService=await createPreauthService({issuerPool:scenario==="issue-ack"?brokenIssuer:issuer,claimPool:scenario==="claim-ack"?brokenClaim:claim,admissionPool:["admission-ack","release-ack"].includes(scenario)?brokenAdmission:admission,admissionKey:key});
    const credentials={email:mail,password:pw,organizationId:String(org)};
    let invoked=0;
    if(scenario==="claim-ack"){
     const issued=await service.begin(credentials,req);assert.equal(issued.status,200);
     assert.equal((await faultService.withClaim(issued,req,async()=>{invoked++;})).status,503);
     assert.equal(brokenClaim.injected,1);assert.equal(brokenClaim.matched,1);
     assert.equal((await service.withClaim(issued,req,async()=>{invoked++;})).status,401);
    }else{
     const result=await faultService.begin(credentials,req);
     assert.deepEqual(result,{status:503});
     const fault=scenario==="issue-ack"?brokenIssuer:brokenAdmission;
     assert.equal(fault.injected,1);assert.equal(fault.matched,1);
     if(scenario!=="admission-ack")assert.equal((await service.begin(credentials,req)).status,401);
    }
    assert.equal(invoked,0);
    assert.equal((await owner.query("SELECT count(*)::int n FROM public.user_sessions WHERE user_id=$1",[subject])).rows[0].n,0);
    assert.equal((await admission.query("SELECT count(*)::int n FROM fmr_auth_admission.leases")).rows[0].n,scenario==="admission-ack"?1:0);
    // Test harness alone clears the deliberately stranded synthetic lease.
    // The application never automatically reclaims it.
    if(scenario==="admission-ack")await admission.query("DELETE FROM fmr_auth_admission.leases");
   }finally{
    await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[subject]);
    await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[subject]);
    await owner.query("DELETE FROM public.users WHERE id=$1",[subject]);
   }
  }
  console.log("ADM06D2C2_COMMIT_ACK_UNCERTAINTY_VERIFIED");
 }finally{
  try{
   if(uid){await probe.query("DELETE FROM fmr_mfa.credential WHERE user_id=$1",[uid]);await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[uid]);await owner.query("DELETE FROM public.users WHERE id=$1",[uid]);}
   for(const id of [org,peer])if(id)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[id]);
  }finally{await Promise.all([owner,probe,runtime,issuer,claim,admission].map(p=>p.end()));}
 }
});

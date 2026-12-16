"use strict";
// Local CI only. Seed inert synthetic evidence with the existing disposable
// postgres fixture authority; the finalizer itself uses its restricted role.
// No browser proof is claimed and no deliverable session credential is created.
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),{execFileSync}=require("node:child_process");
const {randomUUID,randomBytes}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D2C4_INTEGRATION!=="1"||
 !/^[a-f0-9]{12,64}$/.test(process.env.POSTGRES_CONTAINER_ID??""))throw Error("Disposable contention only");
process.env.TENANT_ONLY_MODE="true";
const {runAtomicTransaction}=require("../src/modules/auth/atomic-session-transaction.cjs");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",ssl:false,connectionTimeoutMillis:3000,query_timeout:5000,max:4};
const pool=(user,password)=>new Pool({...config,user,password});
const query="SELECT fmr_mfa.finalize_preauth($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS accepted";
function seed(expiring){
 // Fixed SQL, never interpolated from a request. The two active claims are
 // intentionally synthetic: normal admission permits only one per account.
 const sql=[
 "BEGIN;",
 "DO $$ BEGIN IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' THEN RAISE EXCEPTION 'Disposable fixture only'; END IF; END $$;",
 "INSERT INTO public.users(email,password,role,status) VALUES(gen_random_uuid()::text||'@example.invalid','inert-counter-fixture','Driver','approved') RETURNING id AS uid \\gset",
 "INSERT INTO public.organizations(display_name,slug,status) VALUES('Inert contention fixture',gen_random_uuid()::text,'active') RETURNING organization_id AS org \\gset",
 "INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES(:org,:uid,'admin','approved',gen_random_uuid()::text) RETURNING membership_id AS member \\gset",
 "INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES(:uid,sha256(gen_random_uuid()::text::bytea),decode(repeat('42',91),'hex'),1) RETURNING encode(credential_id,'hex') AS cred,encode(sha256(public_key),'hex') AS keyhash \\gset",
 "WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t) INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,created_at,expires_at,claimed_at,claim_digest) SELECT gen_random_uuid(),sha256(gen_random_uuid()::text::bytea),sha256(gen_random_uuid()::text::bytea),:uid,:org,:member,'admin',decode(:'cred','hex'),decode(:'keyhash','hex'),fmr_mfa.enrollment_generations(:uid,:member,:org),"+(expiring?"t-interval '112 seconds',t+interval '8 seconds',t":"t,t+interval '2 minutes',t")+",sha256(gen_random_uuid()::text::bytea) FROM tick CROSS JOIN generate_series(1,"+(expiring?1:2)+");",
 "SELECT json_build_object('uid',:uid,'org',:org::text,'member',:member::text,'cred',:'cred','keyhash',:'keyhash','claims',json_agg(json_build_object('op',operation_id,'claim',encode(claim_digest,'hex'),'challenge',encode(challenge_digest,'hex'),'expiry',extract(epoch FROM expires_at)*1000))) FROM fmr_mfa.preauth_operation WHERE user_id=:uid;",
 "COMMIT;"
 ].join("\n");
 return JSON.parse(execFileSync("docker",["exec","-i",process.env.POSTGRES_CONTAINER_ID,"psql","-X","-qAt","-U","postgres","-d","fleet_master_assignment_test","-v","ON_ERROR_STOP=1"],{input:sql,encoding:"utf8",timeout:15000}).trim());
}
function args(f,c){
 return [c.op,Buffer.from(c.claim,"hex"),Buffer.from(c.challenge,"hex"),Buffer.from(f.cred,"hex"),Buffer.from(f.keyhash,"hex"),1,2,randomUUID(),randomUUID(),randomBytes(32)];
}
async function fixture(expiring,work){
 const owner=pool("fleet_master_ci","ci_only_app_password"),probe=pool("fleet_master_mfa_probe","ci_only_mfa_probe");
 const finalizer=pool("fleet_master_preauth_final_ci","ci_only_preauth_final");
 const recon=pool("fleet_master_preauth_recon_ci","ci_only_preauth_recon");
 let locker;
 try{
  const f=seed(expiring);
  locker=await owner.connect();
  await locker.query("BEGIN");
  await locker.query("SELECT id FROM public.users WHERE id=$1 FOR UPDATE",[f.uid]);
  const pids=[];
  const invoke=a=>runAtomicTransaction(finalizer,async c=>{
   pids.push(c.processID);
   const r=await c.query(query,a);assert.equal(r.rows.length,1);return r.rows[0].accepted;
  });
  async function waitBlocked(count){
   const deadline=Date.now()+1000;
   while(Date.now()<deadline){
    if(pids.length===count){
     const r=await finalizer.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND wait_event_type='Lock'",[pids]);
     if(r.rows[0].n===count)return;
    }
    await delay(15);
   }
   throw Error("Expected bounded finalizer lock wait not observed");
  }
  async function observe(){
   const sessions=(await owner.query("SELECT id,token_digest,session_version,organization_id,membership_id FROM public.user_sessions WHERE user_id=$1",[f.uid])).rows;
   const counter=Number((await probe.query("SELECT sign_count FROM fmr_mfa.credential WHERE user_id=$1",[f.uid])).rows[0].sign_count);
   return {sessions,counter};
  }
  async function confirmed(a){
   const c=await recon.connect();
   try{
    await c.query("BEGIN READ ONLY");
    const r=await c.query("SELECT fmr_mfa.reconcile_preauth($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS confirmed",a);
    await c.query("COMMIT");return r.rows[0].confirmed;
   }finally{c.release(true);}
  }
  await work({f,locker,owner,invoke,waitBlocked,observe,confirmed});
 }finally{
  if(locker){try{await locker.query("ROLLBACK");}finally{locker.release();}}
  // All fixtures remain private to this disposable DB until container teardown.
  await Promise.all([owner.end(),probe.end(),finalizer.end(),recon.end()]);
 }
}
test("ADM06D2C4 distinct synthetic claims competing for one counter commit only once",{timeout:30000},async()=>{
 await fixture(false,async({f,locker,invoke,waitBlocked,observe,confirmed})=>{
  assert.equal(f.claims.length,2);
  const inputs=f.claims.map(c=>args(f,c));
  const pending=inputs.map(invoke);
  await waitBlocked(2);
  await locker.query("COMMIT");
  const outcomes=await Promise.all(pending);
  assert.deepEqual(outcomes.map(x=>x.status),["committed","committed"]);
  assert.equal(outcomes.filter(x=>x.value===true).length,1);
  assert.equal(outcomes.filter(x=>x.value===false).length,1);
  const winner=outcomes.findIndex(x=>x.value===true);
  const {sessions,counter}=await observe();
  assert.equal(sessions.length,1);assert.equal(counter,2);
  assert.equal(sessions[0].id,inputs[winner][7]);
  assert.deepEqual(sessions[0].token_digest,inputs[winner][9]);
  assert.equal(await confirmed(inputs[winner]),true);
  assert.equal(await confirmed(inputs[1-winner]),false);
 });
 console.log("ADM06D2C4_DISTINCT_CLAIM_COUNTER_RACE_VERIFIED");
});
test("ADM06D2C4 claim valid before lock acquisition expires while waiting and never creates session",{timeout:30000},async()=>{
 await fixture(true,async({f,locker,owner,invoke,waitBlocked,observe,confirmed})=>{
  const a=args(f,f.claims[0]),expiry=Number(f.claims[0].expiry);
  const clock=async()=>Number((await owner.query("SELECT extract(epoch FROM clock_timestamp())*1000 AS tick")).rows[0].tick);
  const initial=await clock();assert.ok(expiry-initial>900,"Fixture deadline too close");
  await delay(Math.max(0,expiry-initial-650));
  assert.ok(await clock()<expiry,"Claim must start before expiry");
  const pending=invoke(a);
  await waitBlocked(1);
  assert.ok(await clock()<expiry,"Lock wait must begin before expiry");
  await delay(Math.max(0,expiry-await clock()+30));
  assert.ok(await clock()>=expiry);
  await locker.query("COMMIT");
  assert.deepEqual(await pending,{status:"committed",value:false});
  const {sessions,counter}=await observe();
  assert.equal(sessions.length,0);assert.equal(counter,1);
  assert.equal(await confirmed(a),false);
 });
 console.log("ADM06D2C4_EXPIRY_DURING_LOCK_WAIT_VERIFIED");
});

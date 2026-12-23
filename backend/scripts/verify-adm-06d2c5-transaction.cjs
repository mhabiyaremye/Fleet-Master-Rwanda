"use strict";
// Disposable CI witness only. No application callback, login secret, or
// runtime grant. Bootstrap connection uses only the existing CI container;
// authorization itself switches to the isolated NOLOGIN assurance role.
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { randomUUID, randomBytes } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const env = process.env;
const port = Number(env.C5_TEST_PORT);
const container = env.POSTGRES_CONTAINER_ID;
if (env.CI !== "true" || env.RUN_ADM06D2C5_INTEGRATION !== "1" ||
    env.NODE_ENV === "production" || env.DATABASE_URL ||
    !/^[a-f0-9]{12,64}$/.test(container ?? "") ||
    !/^\d+$/.test(env.C5_TEST_PORT ?? "") || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw Error("Disposable C5 transaction witness only");
}
const mapped = execFileSync("docker", ["port", container, "5432/tcp"], {encoding:"utf8", timeout:10000}).trim().split(/\r?\n/);
assert.ok(mapped.length && mapped.every(x => x.endsWith(":" + port)), "Wrong disposable port");
const systemId = execFileSync("docker", ["exec", container, "psql", "-X", "-qAt", "-U", "postgres", "-d",
  "fleet_master_assignment_test", "-v", "ON_ERROR_STOP=1", "-c", "SELECT system_identifier::text FROM pg_control_system()"],
  {encoding:"utf8", timeout:10000}).trim();
const pool = new Pool({host:"127.0.0.1", port, database:"fleet_master_assignment_test", user:"postgres",
  password:"ci_only_bootstrap_password", ssl:false, max:5, connectionTimeoutMillis:3000, query_timeout:17000});
const execute = "SELECT fmr_mfa.execute_c5_assured_fixture($1,$2,$3,$4,$5,$6,$7,$8) AS allowed";
const snapshot = "SELECT fmr_mfa.check_session_assurance($1,$2,$3,$4,$5,$6,$7) AS allowed";
const args = f => [f.sid,f.version,f.digest,f.uid,f.org,f.member,"admin"];
const effectArgs = (f,effect) => [...args(f),effect];

async function one(client, sql, values=[]) {
  const r = await client.query(sql,values);
  assert.equal(r.rowCount,1);
  return r.rows[0];
}
async function begin(client, asAssurance=false, isolation="READ COMMITTED") {
  // Fixed trusted test strings; no request parameters enter SQL grammar.
  assert.ok(["READ COMMITTED","REPEATABLE READ"].includes(isolation));
  await client.query("BEGIN ISOLATION LEVEL " + isolation);
  await client.query("SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
  if (asAssurance) await client.query("SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci");
}
async function withClient(work) {
  const c = await pool.connect();
  try { return await work(c); }
  finally {
    await c.query("ROLLBACK").catch(()=>{});
    c.release(true);
  }
}
async function asAssurance(f, effect, isolation="READ COMMITTED") {
  return withClient(async c => {
    await begin(c,true,isolation);
    const r = await one(c,execute,effectArgs(f,effect));
    await c.query("COMMIT");
    return r.allowed;
  });
}
async function inspectEffect(effect) {
  return (await one(pool,"SELECT count(*)::int AS n FROM fmr_mfa.c5_transaction_witness WHERE effect_id=$1",[effect])).n;
}
async function assertNoEffect(f, isolation="READ COMMITTED") {
  const effect = randomUUID();
  assert.equal(await asAssurance(f,effect,isolation),false);
  assert.equal(await inspectEffect(effect),0);
}
// Normal sessions use the actual C4 finalizer with synthetic trusted evidence.
// Aged fixtures construct consistent historical evidence directly to avoid a
// ten-minute/eight-hour sleep. Those are explicitly not real browser proofs.
async function seed(ageMs=null, lastOffsetMs=0) {
  return withClient(async c => {
    await begin(c);
    const f={sid:randomUUID(),version:randomUUID(),digest:randomBytes(32),
      op:randomUUID(),claim:randomBytes(32),challenge:randomBytes(32),cred:randomBytes(32)};
    f.uid=(await one(c,"INSERT INTO public.users(email,password,role,status) VALUES($1,'inert-c5-fixture','Driver','approved') RETURNING id",
      [randomUUID()+"@example.invalid"])).id;
    f.org=(await one(c,"INSERT INTO public.organizations(display_name,slug,status) VALUES('C5 disposable witness',$1,'active') RETURNING organization_id",[randomUUID()])).organization_id;
    f.member=(await one(c,"INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,'admin','approved',$3) RETURNING membership_id",
      [f.org,f.uid,randomUUID()])).membership_id;
    f.key=(await one(c,"INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count) VALUES($1,$2,decode(repeat('42',91),'hex'),$3) RETURNING sha256(public_key) AS key_digest",
      [f.uid,f.cred,ageMs===null?1:2])).key_digest;
    const t=(await one(c,"SELECT (clock_timestamp()-$1::bigint*interval '1 millisecond')::text AS t",[ageMs??0])).t;
    await c.query("INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,created_at,expires_at,claimed_at,claim_digest,consumed_at) "+
      "VALUES($1,$2,$3,$4,$5,$6,'admin',$7,$8,fmr_mfa.enrollment_generations($4,$6,$5),$9::timestamptz-interval '1 second',$9::timestamptz+interval '119 seconds',$9::timestamptz-interval '1 second',$10,$11::timestamptz)",
      [f.op,randomBytes(32),f.challenge,f.uid,f.org,f.member,f.cred,f.key,t,f.claim,ageMs===null?null:t]);
    if (ageMs===null) {
      await c.query("SET SESSION AUTHORIZATION fleet_master_preauth_final_ci");
      const r=await one(c,"SELECT fmr_mfa.finalize_preauth($1,$2,$3,$4,$5,1,2,$6,$7,$8) AS accepted",
        [f.op,f.claim,f.challenge,f.cred,f.key,f.sid,f.version,f.digest]);
      assert.equal(r.accepted,true);
      await c.query("RESET SESSION AUTHORIZATION");
    } else {
      await c.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at) "+
        "VALUES($1,$2,$3,$4,'opaque_v1',$5,$6,$7::timestamptz,$7::timestamptz+$8::bigint*interval '1 millisecond',$7::timestamptz+interval '8 hours')",
        [f.sid,f.uid,f.org,f.member,f.digest,f.version,t,lastOffsetMs]);
      await c.query("INSERT INTO fmr_mfa.preauth_completion_receipt(operation_id,claim_digest,session_id,session_version,session_digest,verified_counter,completed_at) VALUES($1,$2,$3,$4,$5,2,$6::timestamptz)",
        [f.op,f.claim,f.sid,f.version,f.digest,t]);
      await c.query("INSERT INTO fmr_mfa.preauth_session_assurance(operation_id,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,verified_at) VALUES($1,$2,$3,$4,'admin',$5,$6,fmr_mfa.enrollment_generations($2,$4,$3),$7::timestamptz)",
        [f.op,f.uid,f.org,f.member,f.cred,f.key,t]);
    }
    await c.query("COMMIT");
    return f;
  });
}
async function blocked(waiter, blocker) {
  const deadline=Date.now()+3000;
  while(Date.now()<deadline) {
    const r=await one(pool,"SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) AS waiting",[waiter.processID,blocker.processID]);
    if(r.waiting) return;
    await delay(20);
  }
  throw Error("Expected real PostgreSQL blocker not observed");
}
async function contention(f, scenario) {
  const actor=await pool.connect(), locker=await pool.connect();
  let pending;
  const effect=randomUUID();
  try {
    if (scenario==="authority-aba") {
      await begin(locker);
      const email=(await one(locker,"SELECT email FROM public.users WHERE id=$1 FOR UPDATE",[f.uid])).email;
      await locker.query("UPDATE public.users SET email=$2 WHERE id=$1",[f.uid,randomUUID()+"@example.invalid"]);
      await locker.query("UPDATE public.users SET email=$2 WHERE id=$1",[f.uid,email]);
      await begin(actor,true);
      assert.equal((await one(actor,snapshot,args(f))).allowed,true,"Unlocked snapshot still sees pre-ABA authority");
      pending=one(actor,execute,effectArgs(f,effect)); pending.catch(()=>{});
      await blocked(actor,locker);
      await locker.query("COMMIT");
      assert.equal((await pending).allowed,false);
      await actor.query("COMMIT");
      assert.equal(await inspectEffect(effect),0);
    } else if (scenario==="revoke-after-work") {
      await begin(actor,true);
      assert.equal((await one(actor,execute,effectArgs(f,effect))).allowed,true);
      // The effect is still uncommitted. Revocation must wait behind its session lock.
      assert.equal(await inspectEffect(effect),0);
      await begin(locker);
      pending=locker.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=$1",[f.sid]);
      pending.catch(()=>{});
      await blocked(locker,actor);
      await actor.query("COMMIT");
      assert.equal((await pending).rowCount,1);
      await locker.query("COMMIT");
      assert.equal(await inspectEffect(effect),1);
      await assertNoEffect(f);
      await assert.rejects(pool.query("UPDATE public.user_sessions SET revoked_at=NULL,revocation_reason=NULL WHERE id=$1",[f.sid]),{code:"P4093"});
      await assertNoEffect(f);
    } else if (scenario==="revoke-before-work" || scenario==="idle-deadline") {
      await begin(locker);
      await locker.query("SELECT id FROM public.user_sessions WHERE id=$1 FOR UPDATE",[f.sid]);
      if (scenario==="revoke-before-work") {
        await locker.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=$1",[f.sid]);
      } else {
        const before=await one(pool,"SELECT last_activity_at>clock_timestamp()-interval '10 minutes' AS live FROM public.user_sessions WHERE id=$1",[f.sid]);
        assert.equal(before.live,true);
      }
      await begin(actor,true);
      assert.equal((await one(actor,snapshot,args(f))).allowed,true,"Snapshot precedes committed revocation or idle expiry");
      pending=one(actor,execute,effectArgs(f,effect)); pending.catch(()=>{});
      await blocked(actor,locker);
      if (scenario==="idle-deadline") {
        const remaining=Number((await one(locker,"SELECT extract(epoch FROM last_activity_at+interval '10 minutes'-clock_timestamp())*1000 AS ms FROM public.user_sessions WHERE id=$1",[f.sid])).ms);
        assert.ok(remaining>0 && remaining<7000,"Idle session must be live when blocked");
        await delay(remaining+100);
      }
      await locker.query("COMMIT");
      assert.equal((await pending).allowed,false);
      await actor.query("COMMIT");
      assert.equal(await inspectEffect(effect),0);
    } else throw Error("Unexpected fixture scenario");
  } finally {
    // Release a blocker before awaiting a potentially blocked statement.
    actor.release(true); locker.release(true);
    if(pending) await pending.catch(()=>{});
  }
}
async function rollbackAfterEffect(f) {
  const effect=randomUUID();
  await withClient(async c => {
    await begin(c);
    // Trusted test-only fault injection. It exists only in this transaction.
    await c.query("CREATE FUNCTION fmr_mfa.c5_fault_revoke() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ BEGIN UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=NEW.session_id; RETURN NEW; END $$");
    await c.query("REVOKE ALL ON FUNCTION fmr_mfa.c5_fault_revoke() FROM PUBLIC");
    await c.query("CREATE TRIGGER c5_fault_revoke AFTER INSERT ON fmr_mfa.c5_transaction_witness FOR EACH ROW EXECUTE FUNCTION fmr_mfa.c5_fault_revoke()");
    await c.query("SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci");
    await assert.rejects(c.query(execute,effectArgs(f,effect)),{code:"P4094"});
    await c.query("ROLLBACK");
  });
  assert.equal(await inspectEffect(effect),0);
  assert.equal((await one(pool,"SELECT revoked_at IS NULL AS live FROM public.user_sessions WHERE id=$1",[f.sid])).live,true);
  const next=randomUUID();
  assert.equal(await asAssurance(f,next),true);
  assert.equal(await inspectEffect(next),1);
}
async function main() {
  const identity=await one(pool,"SELECT current_database() AS db,session_user AS login,system_identifier::text AS identifier FROM pg_control_system()");
  assert.deepEqual(identity,{db:"fleet_master_assignment_test",login:"postgres",identifier:systemId});
  const f=await seed(), effect=randomUUID();
  assert.equal((await one(pool,execute,effectArgs(f,effect))).allowed,false,"Bootstrap caller must be denied");
  await assertNoEffect(f,"REPEATABLE READ");
  await withClient(async c=>{
    await begin(c,true);
    await assert.rejects(c.query("INSERT INTO fmr_mfa.c5_transaction_witness(effect_id,session_id) VALUES($1,$2)",[randomUUID(),f.sid]),{code:"42501"});
    await c.query("ROLLBACK");
  });
  assert.equal(await asAssurance(f,effect),true);
  assert.equal(await inspectEffect(effect),1);
  // A duplicate effect never silently succeeds.
  await assert.rejects(asAssurance(f,effect),{code:"23505"});
  assert.equal(await inspectEffect(effect),1);
  const unassured={...f,sid:randomUUID(),version:randomUUID(),digest:randomBytes(32)};
  await pool.query("WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS t) INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at) SELECT $1,$2,$3,$4,'opaque_v1',$5,$6,t,t,t+interval '8 hours' FROM tick",
    [unassured.sid,f.uid,f.org,f.member,unassured.digest,unassured.version]);
  await assertNoEffect(unassured);
  await assertNoEffect({...f,digest:randomBytes(32)});
  console.log("ADM06D2C5_ATOMIC_EFFECT_UNASSURED_DENIAL_VERIFIED");
  for (const sql of [
    "UPDATE public.user_sessions SET token_digest=sha256(gen_random_uuid()::text::bytea) WHERE id=$1",
    "UPDATE public.user_sessions SET session_version=gen_random_uuid() WHERE id=$1",
    "UPDATE public.user_sessions SET created_at=created_at-interval '1 second',expires_at=expires_at-interval '1 second' WHERE id=$1",
    "UPDATE public.user_sessions SET last_activity_at=last_activity_at-interval '1 second' WHERE id=$1"
  ]) await assert.rejects(pool.query(sql,[f.sid]),{code:"P4093"});
  await assert.rejects(pool.query("DELETE FROM public.user_sessions WHERE id=$1",[f.sid]),{code:"23503"});
  await pool.query("UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=$1",[f.sid]);
  await pool.query("UPDATE fmr_mfa.credential SET sign_count=3 WHERE user_id=$1",[f.uid]);
  assert.equal(await asAssurance(f,randomUUID()),true);
  await contention(f,"revoke-after-work");
  console.log("ADM06D2C5_SESSION_IDENTITY_REVOCATION_FENCE_VERIFIED");
  await contention(await seed(),"authority-aba");
  await contention(await seed(),"revoke-before-work");
  console.log("ADM06D2C5_AUTHORITY_AND_REVOCATION_CONTENTION_VERIFIED");
  await rollbackAfterEffect(await seed());
  console.log("ADM06D2C5_POST_EFFECT_RECHECK_ROLLBACK_VERIFIED");
  const aged=await seed(3*60*1000);
  assert.equal(await asAssurance(aged,randomUUID()),true);
  const idle=await seed(11*60*1000), absolute=await seed(8*60*60*1000+1000,8*60*60*1000-1000);
  await assertNoEffect(idle); await assertNoEffect(absolute);
  for (const ended of [idle,absolute])
    await assert.rejects(pool.query("UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=$1",[ended.sid]),{code:"P4093"});
  await contention(await seed(10*60*1000-5000),"idle-deadline");
  console.log("ADM06D2C5_IDLE_ABSOLUTE_AND_LOCK_WAIT_EXPIRY_VERIFIED");
  // Fixtures are inert and confined to the disposable CI container teardown.
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());

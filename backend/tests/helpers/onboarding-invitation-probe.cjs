"use strict";
// Test-only persistence witness. Never import from runtime code. Temporary
// tables belong to this one isolated CI connection; no migration or grants.
const assert=require("node:assert/strict");
const {prepareInvitationCredential,invitationDigest,INVITATION_TTL_MS}=require("../../src/modules/accounts/tenant-invitation-credential.cjs");
async function verifyInvitationPersistence(pool,a,b,actorMembershipId){
 assert.equal(process.env.RUN_TENANT_API_INTEGRATION,"1");
 assert.equal(process.env.DB_NAME,"fleet_master_assignment_test");
 assert.equal(process.env.db_name,"fleet_master_assignment_test");
 assert.ok(["localhost","127.0.0.1","::1"].includes(process.env.db_host));
 assert.ok(!process.env.DATABASE_URL);
 const client=await pool.connect();
 try{
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,"fleet_master_assignment_test");
  await client.query("BEGIN");
  await client.query(`CREATE TEMP TABLE onboarding_invitation_probe (
   organization_id bigint NOT NULL, actor_membership_id bigint NOT NULL,
   email text NOT NULL, employee_id text NOT NULL, requested_role text NOT NULL
    CHECK(requested_role IN ('Driver','Fleet Manager','Finance Manager')),
   credential_digest text NOT NULL UNIQUE CHECK(credential_digest ~ '^[0-9a-f]{64}$'),
   issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL CHECK(expires_at>issued_at),
   consumed_at timestamptz, revoked_at timestamptz,
   UNIQUE(organization_id,employee_id)
  ) ON COMMIT DROP`);
  const actor={organizationId:String(a),membershipId:String(actorMembershipId),userId:1,
   role:"admin",accountStatus:"approved",membershipStatus:"approved",organizationStatus:"active"};
  const input={email:"candidate@example.invalid",employeeId:"INVITE-01",role:"Driver"};
  const now=Date.now();
  const prepared=prepareInvitationCredential(actor,input,now);
  assert.equal(prepared.ok,true);
  const {record,secret}=prepared;
  assert.equal(secret.length,43);
  assert.equal(record.credentialDigest,invitationDigest(secret));
  assert.equal(Date.parse(record.expiresAt)-Date.parse(record.issuedAt),INVITATION_TTL_MS);
  assert.ok(!JSON.stringify(record).includes(secret));
  assert.notEqual(prepareInvitationCredential(actor,input,now).secret,secret);
  assert.equal(invitationDigest(secret+"="),null);
  assert.equal(invitationDigest("invalid"),null);
  assert.equal(prepareInvitationCredential({...actor,role:"Driver"},input).ok,false);
  assert.equal(prepareInvitationCredential(actor,input,NaN).ok,false);
  const insert=async r=>client.query(`INSERT INTO pg_temp.onboarding_invitation_probe
   (organization_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[r.organizationId,r.actorMembershipId,r.email,r.employeeId,r.requestedRole,r.credentialDigest,r.issuedAt,r.expiresAt]);
  await insert(record);
  const stored=(await client.query("SELECT * FROM pg_temp.onboarding_invitation_probe")).rows;
  assert.equal(stored.length,1);assert.equal(stored[0].credential_digest,invitationDigest(secret));
  assert.ok(!JSON.stringify(stored).includes(secret));
  // Constraint failures stay inside savepoints; no implicit retry.
  await client.query("SAVEPOINT duplicate_probe");
  await assert.rejects(insert(prepareInvitationCredential(actor,input,now).record),e=>e.code==="23505");
  await client.query("ROLLBACK TO SAVEPOINT duplicate_probe");
  await client.query("RELEASE SAVEPOINT duplicate_probe");
  const peer=prepareInvitationCredential({...actor,organizationId:String(b)},input,now);
  await insert(peer.record);
  // Atomic conditional update is a credential-consumption witness ONLY.
  // No user or membership is created; actual recipient identity proof and
  // transactional authority checks are required before any real redemption.
  const consume=(org,digest,at)=>client.query(`UPDATE pg_temp.onboarding_invitation_probe SET consumed_at=$3
   WHERE organization_id=$1 AND credential_digest=$2 AND consumed_at IS NULL
   AND revoked_at IS NULL AND issued_at<=$3 AND expires_at>$3 RETURNING employee_id`,[org,digest,new Date(at).toISOString()]);
  assert.equal((await consume(b,record.credentialDigest,now)).rowCount,0);
  assert.equal((await consume(a,record.credentialDigest,now+INVITATION_TTL_MS)).rowCount,0);
  assert.equal((await consume(a,record.credentialDigest,now-1)).rowCount,0);
  assert.equal((await consume(a,record.credentialDigest,now)).rowCount,1);
  assert.equal((await consume(a,record.credentialDigest,now)).rowCount,0);
  await client.query("UPDATE pg_temp.onboarding_invitation_probe SET revoked_at=$2 WHERE organization_id=$1",[b,new Date(now).toISOString()]);
  assert.equal((await consume(b,peer.record.credentialDigest,now)).rowCount,0);
  await client.query("ROLLBACK");
  assert.equal((await client.query("SELECT to_regclass('pg_temp.onboarding_invitation_probe') AS name")).rows[0].name,null);
  console.log("ADMIN_ONBOARDING_CREDENTIAL_PERSISTENCE_VERIFIED");
 }finally{
  try{await client.query("ROLLBACK");}finally{client.release();}
 }
}
module.exports={verifyInvitationPersistence};

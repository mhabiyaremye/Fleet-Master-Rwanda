
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");

if (process.env.RUN_AUTHENTICATION_API_INTEGRATION !== "1") {
  test("Authentication integration (opt-in)", { skip: true }, () => {});
} else {
  const TEST_DB = "fleet_master_assignment_test";

  const localDatabaseHosts = new Set([
    "localhost",
    "127.0.0.1",
    "::1",
  ]);

  assert.ok(!process.env.DATABASE_URL);
  assert.ok(localDatabaseHosts.has(process.env.db_host));
  assert.ok(localDatabaseHosts.has(process.env.DB_HOST ?? process.env.db_host));
  assert.equal(process.env.DB_HOST ?? process.env.db_host, process.env.db_host);
  assert.equal(process.env.DB_NAME, TEST_DB);
  assert.equal(process.env.db_name, TEST_DB);

  const testJwtSecret = randomBytes(48).toString("hex");
  process.env.JWT_SECRET = testJwtSecret;
  process.env.TENANT_INTEGRATION_ENABLED = "true";

  const pool = require("../src/config/database.js");
  const bcrypt = require("bcryptjs");
  const jwt = require("jsonwebtoken");

  const fixturePrefix = `AUTH-${randomBytes(6).toString("hex")}`;
  const fixturePassword = randomBytes(24).toString("hex");

  const employeeIds = [];
  const users = {};

  const unknownEmail = `${fixturePrefix}-unknown@example.invalid`;

  let server;
  let baseUrl;
  let databaseVerified = false;

  before(async () => {
    assert.equal(pool.options.database, TEST_DB);

    const { rows } = await pool.query(
      "SELECT current_database() AS name"
    );

    assert.equal(rows[0].name, TEST_DB);
    databaseVerified = true;

    const app = require("../src/app.js");

    assert.equal(process.env.JWT_SECRET, testJwtSecret);

    server = app.listen(0, "127.0.0.1");

    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const legacyHash = await bcrypt.hash(fixturePassword, 10);
    const currentHash = await bcrypt.hash(fixturePassword, 12);

    users.approved = await createUser(
      "approved", "Fleet Manager", "approved", legacyHash
    );

    users.legacy = await createUser(
      "legacy", "Driver", "approved", legacyHash
    );

    users.current = await createUser(
      "current", "Driver", "approved", currentHash
    );

    users.finance = await createUser("finance", "Finance Manager", "approved", legacyHash);

    users.pending = await createUser(
      "pending", "Driver", "pending", legacyHash
    );

    users.rejected = await createUser(
      "rejected", "Driver", "rejected", legacyHash
    );

    users.deactivated = await createUser(
      "deactivated", "Driver", "deactivated", legacyHash
    );
  });

  after(async () => {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
      }
    } finally {
      try {
        if (databaseVerified) {
          const client = await pool.connect();

          try {
            await client.query("BEGIN");

            await client.query(
              `DELETE FROM public.user_sessions
               WHERE user_id IN (
                 SELECT id FROM public.users
                 WHERE employee_id = ANY($1::text[])
               )`,
              [employeeIds]
            );

            await client.query(
              `DELETE FROM public.users
               WHERE employee_id = ANY($1::text[])`,
              [employeeIds]
            );

            await client.query("COMMIT");
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        }
      } finally {
        await pool.end();
      }
    }
  });

  async function createUser(name, role, status, passwordHash) {
    assert.ok(databaseVerified);

    const employeeId = `${fixturePrefix}-${name}`;
    const email = `${employeeId}@example.invalid`;

    const { rows } = await pool.query(
      `INSERT INTO public.users (
         email, password, employee_id,
         firstname, lastname, role, status
       )
       VALUES ($1, $2, $3, 'Authentication', 'Fixture', $4, $5)
       RETURNING id`,
      [email, passwordHash, employeeId, role, status]
    );

    employeeIds.push(employeeId);

    return { id: rows[0].id, email, employeeId, role };
  }

  async function login(body) {
    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });

    return {
      status: response.status,
      headers: response.headers,
      data: await response.json(),
    };
  }

  async function expectSuccessfulLogin(user, email = user.email) {
    const response = await login({
      email,
      password: fixturePassword,
    });

    assert.equal(response.status, 200);
    assert.equal(response.data.success, true);
    assert.equal(response.data.role, user.role);
    assert.equal(typeof response.data.token, "string");

    const claims = jwt.verify(
      response.data.token,
      testJwtSecret,
      { algorithms: ["HS256"] }
    );

    assert.equal(String(claims.userId), String(user.id));

    return { response, claims };
  }

  function expectInvalidCredentials(response) {
    assert.equal(response.status, 401);

    assert.deepEqual(response.data, {
      success: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password",
    });
  }

  function expectInvalidInput(response) {
    assert.equal(response.status, 400);

    assert.deepEqual(response.data, {
      success: false,
      code: "INVALID_LOGIN_INPUT",
      message: "Invalid login credentials",
    });
  }

  async function countFixtureSessions() {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM public.user_sessions
       WHERE user_id IN (
         SELECT id FROM public.users
         WHERE employee_id = ANY($1::text[])
       )`,
      [employeeIds]
    );

    return rows[0].count;
  }

  test("approved account can authenticate", async () => {
    await expectSuccessfulLogin(users.approved);
  });

  test("legacy bcrypt cost-10 account can authenticate", async () => {
    await expectSuccessfulLogin(users.legacy);
  });

  test("bcrypt cost-12 account can authenticate", async () => {
    await expectSuccessfulLogin(users.current);
  });

  test("email identity is case insensitive", async () => {
    await expectSuccessfulLogin(
      users.approved,
      users.approved.email.toUpperCase()
    );
  });

  test("surrounding email spaces are normalized", async () => {
    await expectSuccessfulLogin(
      users.approved,
      `  ${users.approved.email}  `
    );
  });

  test("incorrect password is rejected", async () => {
    expectInvalidCredentials(await login({
      email: users.approved.email,
      password: "incorrect-password",
    }));
  });

  test("unknown email is rejected", async () => {
    expectInvalidCredentials(await login({
      email: unknownEmail,
      password: fixturePassword,
    }));
  });

  for (const status of ["pending", "rejected", "deactivated"]) {
    test(`${status} account cannot authenticate`, async () => {
      expectInvalidCredentials(await login({
        email: users[status].email,
        password: fixturePassword,
      }));
    });
  }

  test("missing email is rejected", async () => {
    expectInvalidInput(await login({
      password: fixturePassword,
    }));
  });

  test("missing password is rejected", async () => {
    expectInvalidInput(await login({
      email: users.approved.email,
    }));
  });

  test("non-string email is rejected", async () => {
    expectInvalidInput(await login({
      email: 12345,
      password: fixturePassword,
    }));
  });

  test("non-string password is rejected", async () => {
    expectInvalidInput(await login({
      email: users.approved.email,
      password: { invalid: true },
    }));
  });

  test("invalid email format is rejected", async () => {
    expectInvalidInput(await login({
      email: "invalid-email",
      password: fixturePassword,
    }));
  });

  test("oversized credentials are rejected", async () => {
    expectInvalidInput(await login({
      email: `${"a".repeat(255)}@example.invalid`,
      password: fixturePassword,
    }));

    expectInvalidInput(await login({
      email: users.approved.email,
      password: "a".repeat(1025),
    }));
  });

  test("authentication failures expose consistent responses", async () => {
    const responses = await Promise.all([
      login({
        email: unknownEmail,
        password: fixturePassword,
      }),
      login({
        email: users.approved.email,
        password: "incorrect-password",
      }),
      login({
        email: users.current.email,
        password: "incorrect-password",
      }),
      login({
        email: users.pending.email,
        password: fixturePassword,
      }),
      login({
        email: users.rejected.email,
        password: fixturePassword,
      }),
      login({
        email: users.deactivated.email,
        password: fixturePassword,
      }),
    ]);

    for (const response of responses) {
      expectInvalidCredentials(response);
      assert.deepEqual(response.data, responses[0].data);
    }
  });

  test("failed authentication creates no session", async () => {
    const beforeCount = await countFixtureSessions();

    expectInvalidCredentials(await login({
      email: users.approved.email,
      password: "incorrect-password",
    }));

    expectInvalidCredentials(await login({
      email: users.pending.email,
      password: fixturePassword,
    }));

    expectInvalidCredentials(await login({
      email: unknownEmail,
      password: fixturePassword,
    }));

    expectInvalidInput(await login({
      email: users.approved.email,
    }));

    assert.equal(await countFixtureSessions(), beforeCount);
  });

  test("JWT and database session expiration are aligned", async () => {
    const { claims } = await expectSuccessfulLogin(users.approved);

    const { rows } = await pool.query(
      `SELECT user_id, expires_at, revoked_at
       FROM public.user_sessions
       WHERE id = $1`,
      [claims.sid]
    );

    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].user_id), String(users.approved.id));
    assert.equal(rows[0].revoked_at, null);

    assert.equal(claims.exp - claims.iat, 8 * 60 * 60);
    assert.equal(
      new Date(rows[0].expires_at).getTime(),
      claims.exp * 1000
    );
  });

  test("login responses prevent caching", async () => {
    const { response } = await expectSuccessfulLogin(users.approved);

    assert.equal(response.headers.get("cache-control"), "no-store");

    const rejected = await login({
      email: unknownEmail,
      password: fixturePassword,
    });

    expectInvalidCredentials(rejected);
    assert.equal(rejected.headers.get("cache-control"), "no-store");

    const invalid = await login({});

    expectInvalidInput(invalid);
    assert.equal(invalid.headers.get("cache-control"), "no-store");
  });

  function registrationFixture(suffix) {
    const employeeId = `${fixturePrefix}-registration-${suffix}`;
    employeeIds.push(employeeId);
    return {
      firstname: "Test",
      lastname: "Registration",
      employeeId,
      email: `${employeeId}@example.invalid`,
      gender: "Female",
      password: fixturePassword,
    };
  }

  async function register(body) {
    const response = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }

  test("registration stores only a pending account and a cost-12 password hash", async () => {
    const body = registrationFixture("pending");
    const result = await register({ ...body, role: "admin", status: "approved" });
    assert.equal(result.status, 201);
    assert.equal(result.data.success, true);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.data.token, undefined);
    const { rows } = await pool.query("SELECT role, status, password FROM public.users WHERE employee_id = $1", [body.employeeId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].role, null);
    assert.equal(rows[0].status, "pending");
    assert.equal(bcrypt.getRounds(rows[0].password), 12);
    assert.ok(await bcrypt.compare(body.password, rows[0].password));
    expectInvalidCredentials(await login({ email: body.email, password: body.password }));
  });

  test("registration rejects invalid field types and oversized passwords", async () => {
    const body = registrationFixture("invalid");
    for (const patch of [
      { firstname: {} }, { lastname: " " }, { employeeId: 42 },
      { gender: "invalid" }, { email: "invalid" },
      { password: "short" }, { password: "é".repeat(37) },
      { password: { invalid: true } }, { employeeId: "x".repeat(129) },
    ]) {
      const result = await register({ ...body, ...patch });
      assert.equal(result.status, 400);
      assert.equal(result.data.code, "INVALID_REGISTRATION_INPUT");
    }
    const { rows } = await pool.query("SELECT id FROM public.users WHERE employee_id = $1", [body.employeeId]);
    assert.equal(rows.length, 0);
  });

  test("normalized duplicate email and duplicate employee ID return the same conflict response", async () => {
    const body = registrationFixture("duplicate");
    assert.equal((await register(body)).status, 201);
    const other = registrationFixture("other");
    const duplicateEmail = await register({ ...other, email: body.email.toUpperCase() });
    const duplicateId = await register({ ...body, email: other.email });
    assert.equal(duplicateEmail.status, 409);
    assert.equal(duplicateId.status, 409);
    assert.deepEqual(duplicateEmail.data, duplicateId.data);
  });

  test("concurrent duplicate registrations persist exactly one pending account", async () => {
    const body = registrationFixture("concurrent");
    const results = await Promise.all([register(body), register(body)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    const { rows } = await pool.query("SELECT status, role FROM public.users WHERE employee_id = $1", [body.employeeId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "pending");
    assert.equal(rows[0].role, null);
  });


  async function logout(token, body = {}) {
    return fetch(`${baseUrl}/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  }

  test("logout revokes only the authenticated session and rejects replay", async () => {
    const first = await expectSuccessfulLogin(users.approved);
    const second = await expectSuccessfulLogin(users.approved);
    const token = first.response.data.token;
    // Body identities cannot select the session to revoke.
    const result = await logout(token, { sid: second.claims.sid, userId: users.approved.id });
    assert.equal(result.status, 204);
    assert.equal(result.headers.get("cache-control"), "no-store");
    const { rows } = await pool.query("SELECT id, revoked_at, revocation_reason FROM public.user_sessions WHERE id = ANY($1::uuid[])", [[first.claims.sid, second.claims.sid]]);
    const revoked = rows.find(row => row.id === first.claims.sid);
    const retained = rows.find(row => row.id === second.claims.sid);
    assert.ok(revoked.revoked_at);
    assert.equal(revoked.revocation_reason, "user_logout");
    assert.equal(retained.revoked_at, null);
    const readFleet = token => fetch(`${baseUrl}/vehicles`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
    assert.equal((await readFleet(token)).status, 401);
    assert.equal((await readFleet(second.response.data.token)).status, 200);
    assert.equal((await logout(token)).status, 401);
  });

  test("logout rejects missing and invalid tokens without caching", async () => {
    for (const token of [null, "invalid-token"]) {
      const result = await logout(token);
      assert.equal(result.status, 401);
      assert.equal(result.headers.get("cache-control"), "no-store");
    }
  });

  test("authenticated profile returns only registered names and the current role", async () => {
    const { response } = await expectSuccessfulLogin(users.approved);
    const result = await fetch(`${baseUrl}/auth/me?userId=${users.legacy.id}`, {
      headers: { Authorization: `Bearer ${response.data.token}` },
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { success: true, profile: { firstname: "Authentication", lastname: "Fixture", role: "Fleet Manager" } });
  });

  test("Driver and Finance identities cannot access fleet or administrator data", async () => {
    for (const user of [users.legacy, users.finance]) {
      const { response } = await expectSuccessfulLogin(user);
      const headers = { Authorization: "Bearer " + response.data.token };
      const profile = await fetch(baseUrl + "/auth/me", { headers });
      assert.equal(profile.status, 200);
      assert.equal((await profile.json()).profile.role, user.role);
      for (const route of ["/vehicles", "/vehicles/approved-employees", "/fuel-planning", "/get-all-users", "/get-pending-users", "/get-deactivated-users", "/get-rejected-users", "/accounts"]) {
        const result = await fetch(baseUrl + route, { headers, signal: AbortSignal.timeout(10000) });
        assert.equal(result.status, 403, user.role + " " + route);
      }
    }
  });

  test("profile rejects missing and invalid credentials without caching", async () => {
    for (const token of [null, "invalid-token"]) {
      const result = await fetch(`${baseUrl}/auth/me`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(result.status, 401);
      assert.equal(result.headers.get("cache-control"), "no-store");
      assert.equal((await result.json()).profile, undefined);
    }
  });

  test("revoked sessions cannot retrieve a profile", async () => {
    const { response } = await expectSuccessfulLogin(users.approved);
    assert.equal((await logout(response.data.token)).status, 204);
    const result = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${response.data.token}` },
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(result.status, 401);
    assert.equal((await result.json()).profile, undefined);
  });

  test("organization login uses membership role and rejects legacy route access",async()=>{
    const tag=randomBytes(8).toString("hex"),orgs=[];
    try{
      for(const suffix of ["a","b"]){orgs.push((await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Auth tenant',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id);}
      const [a,b]=orgs;
      await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'DR-1','Driver','approved')",[a,users.approved.id]);
      const post=(organizationId,password=fixturePassword)=>fetch(baseUrl+"/api/tenant/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:users.approved.email,password,organizationId}),signal:AbortSignal.timeout(10000)});
      assert.equal((await post(b)).status,401);
      assert.equal((await post(a,"incorrect")).status,401);
      const response=await post(a);assert.equal(response.status,200);
      const data=await response.json();assert.equal(data.role,"Driver");assert.equal(data.organizationId,a);
      const claims=jwt.verify(data.token,testJwtSecret,{algorithms:["HS256"],audience:"fleet-master-tenant",issuer:"fleet-master"});
      const headers={Authorization:"Bearer "+data.token};
      const me=await fetch(baseUrl+"/api/tenant/auth/me",{headers});assert.equal(me.status,200);assert.equal((await me.json()).profile.role,"Driver");
      for(const route of ["/vehicles","/auth/me","/fuel-planning","/get-all-users"])assert.equal((await fetch(baseUrl+route,{headers})).status,401);
      // Even a validly signed legacy-shaped token with this scoped session is rejected.
      const disguised=jwt.sign({userId:claims.userId,sid:claims.sid},testJwtSecret,{algorithm:"HS256",expiresIn:"8h"});
      assert.equal((await fetch(baseUrl+"/vehicles",{headers:{Authorization:"Bearer "+disguised}})).status,401);
      const legacy=await expectSuccessfulLogin(users.approved);
      assert.equal((await fetch(baseUrl+"/api/tenant/auth/me",{headers:{Authorization:"Bearer "+legacy.response.data.token}})).status,401);
      assert.equal((await fetch(baseUrl+"/api/tenant/auth/logout",{method:"POST",headers})).status,204);
      assert.equal((await fetch(baseUrl+"/api/tenant/auth/me",{headers})).status,401);
    }finally{
      if(orgs.length){await pool.query("DELETE FROM public.user_sessions WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.organization_memberships WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}
    }
  });


  test("JWT routes reject opaque legacy session identifiers without touching or revoking rows",async()=>{
    const {randomUUID}=require("node:crypto");
    const {generateSessionCredential,digestSessionCredential}=require("../src/modules/auth/session-credential.js");
    const id=randomUUID();
    const {rows:[before]}=await pool.query(`WITH t AS (SELECT statement_timestamp() AS n)
      INSERT INTO public.user_sessions(id,user_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at)
      SELECT $1,$2,'opaque_v1',$3,$4,n-interval '2 minutes',n-interval '2 minutes',n+interval '7 hours 58 minutes' FROM t
      RETURNING last_activity_at,revoked_at`,[id,users.approved.id,digestSessionCredential(generateSessionCredential()),randomUUID()]);
    const token=jwt.sign({userId:users.approved.id,sid:id},testJwtSecret,{algorithm:"HS256",expiresIn:"1 hour"});
    const headers={Authorization:"Bearer "+token};
    try{
      for(const route of ["/auth/me","/vehicles"])assert.equal((await fetch(baseUrl+route,{headers})).status,401);
      assert.equal((await logout(token)).status,401);
      assert.deepEqual((await pool.query("SELECT last_activity_at,revoked_at FROM public.user_sessions WHERE id=$1",[id])).rows[0],before);
    }finally{await pool.query("DELETE FROM public.user_sessions WHERE id=$1",[id]);}
  });
  test("tenant JWT routes reject opaque scoped sessions even with validly signed claims",async()=>{
    const {randomUUID}=require("node:crypto");
    const {generateSessionCredential,digestSessionCredential}=require("../src/modules/auth/session-credential.js");
    const id=randomUUID();
    const org=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Synthetic transition',$1,'active') RETURNING organization_id",[randomUUID()])).rows[0].organization_id;
    try{
      const member=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'TEST-1','Fleet Manager','approved') RETURNING membership_id",[org,users.approved.id])).rows[0].membership_id;
      const {rows:[before]}=await pool.query(`WITH t AS (SELECT statement_timestamp() AS n)
        INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at)
        SELECT $1,$2,$3,$4,'opaque_v1',$5,$6,n-interval '2 minutes',n-interval '2 minutes',n+interval '7 hours 58 minutes' FROM t
        RETURNING last_activity_at,revoked_at`,[id,users.approved.id,org,member,digestSessionCredential(generateSessionCredential()),randomUUID()]);
      const token=jwt.sign({userId:users.approved.id,sid:id,organizationId:org},testJwtSecret,{algorithm:"HS256",audience:"fleet-master-tenant",issuer:"fleet-master",expiresIn:"1 hour"});
      const headers={Authorization:"Bearer "+token};
      for(const route of ["/api/tenant/auth/me","/api/tenant/vehicles"])assert.equal((await fetch(baseUrl+route,{headers})).status,401);
      assert.equal((await fetch(baseUrl+"/api/tenant/auth/logout",{method:"POST",headers})).status,401);
      assert.deepEqual((await pool.query("SELECT last_activity_at,revoked_at FROM public.user_sessions WHERE id=$1",[id])).rows[0],before);
    }finally{
      await pool.query("DELETE FROM public.user_sessions WHERE id=$1",[id]);
      await pool.query("DELETE FROM public.organization_memberships WHERE organization_id=$1",[org]);
      await pool.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);
    }
  });

  test("administrator deletion requires authorization, exact confirmation and eligible status; preserves dependencies",async()=>{
    const hash=await bcrypt.hash(fixturePassword,10);
    const admin=await createUser("delete-admin","admin","approved",hash);
    const target=await createUser("delete-target","Driver","rejected",hash);
    const blocked=await createUser("delete-blocked","Driver","deactivated",hash);
    const {response}=await expectSuccessfulLogin(admin);
    const token=response.data.token;
    const driver=(await expectSuccessfulLogin(users.legacy)).response.data.token;
    const del=(auth,employeeId,expectedStatus,confirmation=employeeId)=>fetch(baseUrl+"/accounts",{method:"DELETE",headers:{"Content-Type":"application/json",...(auth?{Authorization:"Bearer "+auth}:{})},body:JSON.stringify({employeeId,expectedStatus,confirmation})});
    assert.equal((await del(null,target.employeeId,"rejected")).status,401);
    assert.equal((await del(driver,target.employeeId,"rejected")).status,403);
    assert.equal((await del(token,target.employeeId,"rejected","wrong")).status,400);
    for(const extra of [{organizationId:"2"},{role:"admin"},{membershipId:"7"}]){
      const invalid=await fetch(baseUrl+"/accounts",{method:"DELETE",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({employeeId:target.employeeId,confirmation:target.employeeId,expectedStatus:"rejected",...extra}),signal:AbortSignal.timeout(20000)});
      assert.equal(invalid.status,400);assert.equal((await invalid.json()).code,"INVALID_DELETE_REQUEST");
    }
    assert.equal((await del(token,target.employeeId,"approved")).status,400);
    assert.equal((await del(token,admin.employeeId,"deactivated")).status,403);
    assert.equal((await del(token,users.approved.employeeId,"deactivated")).status,409);
    const snapshot=await fetch(baseUrl+"/accounts",{headers:{Authorization:"Bearer "+token}});
    assert.equal(snapshot.status,200);
    assert.equal(snapshot.headers.get("cache-control"),"no-store");
    const managed=(await snapshot.json()).users;
    assert.ok(managed.some(u=>u.employee_id===target.employeeId&&u.status==="rejected"));
    assert.ok(managed.some(u=>u.employee_id===blocked.employeeId&&u.status==="deactivated"));
    assert.ok(managed.some(u=>u.employee_id===users.approved.employeeId&&u.status==="approved"));
    assert.ok(managed.some(u=>u.employee_id===users.pending.employeeId&&u.status==="pending"));
    assert.ok(managed.every(u=>u.role!=="admin"&&!Object.hasOwn(u,"password")));
    assert.equal(new Set(managed.map(u=>u.employee_id)).size,managed.length);
    assert.equal((await fetch(baseUrl+"/accounts")).status,401);
    assert.equal((await fetch(baseUrl+"/accounts",{headers:{Authorization:"Bearer "+driver}})).status,403);
    const listed=await fetch(baseUrl+"/get-rejected-users",{headers:{Authorization:"Bearer "+token}});
    assert.equal(listed.status,200);
    const records=(await listed.json()).users;
    assert.ok(records.some(u=>u.employee_id===target.employeeId));
    assert.ok(records.every(u=>!Object.hasOwn(u,"password")));
    const vehicle=(await pool.query("INSERT INTO public.vehicles(plate_number,make,model,year,status,assigned_driver_id) VALUES ($1,'Test','Test',2020,'in use',$2) RETURNING vehicle_id",[fixturePrefix,blocked.employeeId])).rows[0].vehicle_id;
    try{
      const result=await del(token,blocked.employeeId,"deactivated");
      assert.equal(result.status,409);assert.equal((await result.json()).code,"ACCOUNT_HAS_DEPENDENCIES");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.users WHERE id=$1",[blocked.id])).rows[0].n,1);
      assert.equal((await pool.query("SELECT assigned_driver_id FROM public.vehicles WHERE vehicle_id=$1",[vehicle])).rows[0].assigned_driver_id,blocked.employeeId);
    }finally{await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[vehicle]);}
    const deleted=await del(token,target.employeeId,"rejected");
    assert.equal(deleted.status,200);assert.equal((await deleted.json()).success,true);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.users WHERE id=$1",[target.id])).rows[0].n,0);
    assert.equal((await del(token,target.employeeId,"rejected")).status,404);
  });

  test("ACC-01 deactivation rolls back account status when session revocation fails", async () => {
    const hash=await bcrypt.hash(fixturePassword,10);
    const admin=await createUser("deactivation-rollback-admin","admin","approved",hash);
    const target=await createUser("deactivation-rollback-target","Driver","approved",hash);
    const token=(await expectSuccessfulLogin(admin)).response.data.token;
    const active=await expectSuccessfulLogin(target);
    // Disposable CI database only. Constrain this synthetic user alone so
    // session revocation fails after the account update, proving atomicity.
    assert.ok(Number.isSafeInteger(Number(target.id))&&Number(target.id)>0);
    const constraint="acc01_revoke_failure_fixture";
    await pool.query("ALTER TABLE public.user_sessions ADD CONSTRAINT "+constraint+" CHECK (user_id <> "+Number(target.id)+" OR revoked_at IS NULL) NOT VALID");
    try{
      const res=await fetch(baseUrl+"/deactivated",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({employeeId:target.employeeId}),signal:AbortSignal.timeout(20000)});
      assert.equal(res.status,500);
      assert.equal((await res.json()).code,"ACCOUNT_TRANSITION_FAILED");
      assert.deepEqual((await pool.query("SELECT status,role FROM public.users WHERE id=$1",[target.id])).rows[0],{status:"approved",role:"Driver"});
      assert.equal((await pool.query("SELECT revoked_at FROM public.user_sessions WHERE id=$1",[active.claims.sid])).rows[0].revoked_at,null);
      const profile=await fetch(baseUrl+"/auth/me",{headers:{Authorization:"Bearer "+active.response.data.token},signal:AbortSignal.timeout(10000)});
      assert.equal(profile.status,200);
    }finally{await pool.query("ALTER TABLE public.user_sessions DROP CONSTRAINT "+constraint);}
  });

  test("administrator lifecycle transitions enforce status, authorization, concurrency and session revocation", async () => {
    const hash = await bcrypt.hash(fixturePassword, 10);
    const admin = await createUser("lifecycle-admin", "admin", "approved", hash);
    const second = await createUser("lifecycle-admin-two", "admin", "approved", hash);
    const pending = await createUser("lifecycle-pending", null, "pending", hash);
    const rejected = await createUser("lifecycle-reject", null, "pending", hash);
    const race = await createUser("lifecycle-race", null, "pending", hash);
    const inactive = await createUser("lifecycle-inactive", "Finance Manager", "deactivated", hash);
    const token = (await expectSuccessfulLogin(admin)).response.data.token;
    const token2 = (await expectSuccessfulLogin(second)).response.data.token;
    const driver = (await expectSuccessfulLogin(users.legacy)).response.data.token;
    const patch = async (route, auth, employeeId, role) => {
      const res = await fetch(baseUrl + route, {
        method: "PATCH", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: "Bearer " + auth } : {}) },
        body: JSON.stringify({ employeeId, ...(role === undefined ? {} : { role }) }),
        signal: AbortSignal.timeout(20000),
      });
      return { status: res.status, data: await res.json(), cache: res.headers.get("cache-control") };
    };
    const state = async user => (await pool.query("SELECT status, role FROM public.users WHERE id=$1", [user.id])).rows[0];
    for (const [route, target] of [["/approval", pending], ["/rejected", pending], ["/deactivated", pending], ["/reactivate", inactive]]) {
      const role = route === "/approval" ? "Driver" : undefined;
      assert.equal((await patch(route, null, target.employeeId, role)).status, 401);
      assert.equal((await patch(route, driver, target.employeeId, role)).status, 403);
      assert.equal((await patch(route, token, 123, role)).status, 400);
      assert.equal((await patch(route, token, admin.employeeId, role)).status, 403);
      assert.equal((await patch(route, token, fixturePrefix + "-missing", role)).status, 404);
      const extra = await fetch(baseUrl + route, {
        method: "PATCH", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ employeeId: target.employeeId, ...(role === undefined ? {} : { role }), organizationId: "2" }),
        signal: AbortSignal.timeout(20000),
      });
      assert.equal(extra.status, 400);
      assert.equal((await extra.json()).code, "INVALID_ACCOUNT_TRANSITION");
      if (route !== "/approval") assert.equal((await patch(route, token, target.employeeId, "Driver")).status, 400);
    }
    assert.equal((await patch("/approval", token, pending.employeeId, "admin")).status, 400);
    assert.deepEqual(await state(pending), { status: "pending", role: null });
    const approved = await patch("/approval", token, pending.employeeId, "Driver");
    assert.equal(approved.status, 200); assert.equal(approved.data.success, true); assert.equal(approved.cache, "no-store");
    assert.deepEqual(await state(pending), { status: "approved", role: "Driver" });
    assert.equal((await patch("/approval", token, pending.employeeId, "Finance Manager")).status, 409);
    assert.equal((await patch("/rejected", token, pending.employeeId)).status, 409);
    assert.equal((await patch("/rejected", token, rejected.employeeId)).status, 200);
    assert.deepEqual(await state(rejected), { status: "rejected", role: null });
    assert.equal((await patch("/approval", token, rejected.employeeId, "Driver")).status, 409);
    // Different administrators race over the same pending request; one wins.
    const conflict = await Promise.all([
      patch("/approval", token, race.employeeId, "Fleet Manager"),
      patch("/rejected", token2, race.employeeId),
    ]);
    assert.deepEqual(conflict.map(r=>r.status).sort(), [200,409]);
    assert.equal(conflict.find(r=>r.status===409).data.code, "ACCOUNT_STATUS_CHANGED");
    assert.deepEqual(await state(race), conflict[0].status===200
      ? { status: "approved", role: "Fleet Manager" } : { status: "rejected", role: null });
    const reactivations = await Promise.all([
      patch("/reactivate", token, inactive.employeeId),
      patch("/reactivate", token2, inactive.employeeId),
    ]);
    assert.deepEqual(reactivations.map(r=>r.status).sort(), [200,409]);
    assert.deepEqual(await state(inactive), { status: "approved", role: "Finance Manager" });
    const active = await expectSuccessfulLogin({...pending, role: "Driver"});
    const active2=await expectSuccessfulLogin({...pending,role:"Driver"});
    const deactivations=await Promise.all([patch("/deactivated",token,pending.employeeId),patch("/deactivated",token2,pending.employeeId)]);
    assert.deepEqual(deactivations.map(r=>r.status).sort(),[200,409]);
    assert.equal(deactivations.find(r=>r.status===409).data.code,"ACCOUNT_STATUS_CHANGED");
    assert.equal(deactivations.find(r=>r.status===200).cache,"no-store");
    const sessions=(await pool.query("SELECT revoked_at,revocation_reason FROM public.user_sessions WHERE id=ANY($1::uuid[])",[[active.claims.sid,active2.claims.sid]])).rows;
    assert.equal(sessions.length,2);
    assert.ok(sessions.every(s=>s.revoked_at&&s.revocation_reason==="account_deactivated"));
    assert.deepEqual(await state(pending), { status: "deactivated", role: "Driver" });
    const session = (await pool.query("SELECT revoked_at, revocation_reason FROM public.user_sessions WHERE id=$1", [active.claims.sid])).rows[0];
    assert.ok(session.revoked_at); assert.equal(session.revocation_reason, "account_deactivated");
    const profile = () => fetch(baseUrl + "/auth/me", { headers: { Authorization: "Bearer " + active.response.data.token }, signal: AbortSignal.timeout(10000) });
    assert.equal((await profile()).status, 401);
    assert.equal((await patch("/reactivate", token, pending.employeeId)).status, 200);
    assert.equal((await profile()).status, 401);
    await expectSuccessfulLogin({...pending, role: "Driver"});
  });

}

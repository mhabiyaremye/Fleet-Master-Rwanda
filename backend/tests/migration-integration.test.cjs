const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { loadEnvFile } = require("node:process");
const { Pool } = require("pg");

// Load environment configuration.
const projectRoot = path.resolve(__dirname, "../..");
loadEnvFile(path.join(projectRoot, ".env"));

// Dedicated testing databases.
const BASELINE_DATABASE = "fleet_master_baseline_test";
const RUNNER_DATABASE = "fleet_master_runner_test";

// Shared PostgreSQL configuration.
const databaseConfig = {
  user: process.env.db_user,
  host: process.env.db_host,
  password: process.env.db_password,
  port: Number(process.env.db_port || 5432),
  connectionTimeoutMillis: 5000,
};

// Connection for baseline verification.
const baselinePool = new Pool({
  ...databaseConfig,
  database: BASELINE_DATABASE,
});

// Connection for migration execution tests.
const runnerPool = new Pool({
  ...databaseConfig,
  database: RUNNER_DATABASE,
});

// TEST 1: Verify the official baseline.
test("baseline migration is recorded and application tables exist", async () => {
  const client = await baselinePool.connect();

  try {
    const identity = await client.query(
      "SELECT current_database() AS database_name",
    );

    assert.equal(identity.rows[0].database_name, BASELINE_DATABASE);

    const migrations = await client.query(`
      SELECT filename
      FROM public.schema_migrations
      ORDER BY filename
    `);

    assert.deepEqual(
      migrations.rows.map((row) => row.filename),
      ["0001_baseline_schema.sql"],
    );

    const tables = await client.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename <> 'schema_migrations'
      ORDER BY tablename
    `);

    assert.deepEqual(
      tables.rows.map((row) => row.tablename),
      [
        "fuel_budget_items",
        "fuel_budget_proposals",
        "maintenance_records",
        "user_sessions",
        "users",
        "vehicles",
      ],
    );
  } finally {
    client.release();
  }
});

test("reapplying migrations does not duplicate history", async () => {
  // Verify the test is connected to the intended database.
  const identity = await runnerPool.query(
    "SELECT current_database() AS database_name",
  );

  assert.equal(identity.rows[0].database_name, RUNNER_DATABASE);

  // Capture migration history before rerunning.
  const before = await runnerPool.query(`
    SELECT filename, checksum
    FROM public.schema_migrations
    ORDER BY filename
  `);

  assert.equal(before.rows.length, 1);
  assert.equal(before.rows[0].filename, "0001_create_probe.sql");

  // Execute the actual migration runner a second time.
  const result = spawnSync(
    process.execPath,
    [
      path.resolve(__dirname, "../scripts/migrate.cjs"),
      "apply",
      RUNNER_DATABASE,
    ],
    {
      encoding: "utf8",
      timeout: 15000,
    },
  );

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Applied: 0/);

  // The migration history must remain unchanged.
  const after = await runnerPool.query(`
    SELECT filename, checksum
    FROM public.schema_migrations
    ORDER BY filename
  `);

  assert.deepEqual(after.rows, before.rows);

  // The original table must still exist.
  const table = await runnerPool.query(`
    SELECT to_regclass('public.migration_test_probe') AS probe
  `);

  assert.notEqual(table.rows[0].probe, null);
});

// TEST 2: Verify transactional rollback.
test("failed migration rolls back schema and history", async () => {
  const fixtureDir = path.resolve(__dirname, "fixtures/migrations");

  const fixturePath = path.join(fixtureDir, "0002_rollback_probe.sql");

  // Do not overwrite an existing fixture.
  assert.equal(
    fs.existsSync(fixturePath),
    false,
    "Temporary rollback fixture already exists",
  );

  // Verify that we're querying the correct test database.
  const identity = await runnerPool.query(
    "SELECT current_database() AS database_name",
  );

  assert.equal(identity.rows[0].database_name, RUNNER_DATABASE);

  // Confirm that the first test migration was applied.
  const initialMigration = await runnerPool.query(`
    SELECT EXISTS (
      SELECT 1
      FROM public.schema_migrations
      WHERE filename = '0001_create_probe.sql'
    ) AS applied
  `);

  assert.equal(initialMigration.rows[0].applied, true);

  // Check that the rollback probe does not exist.
  const existing = await runnerPool.query(`
    SELECT
      to_regclass('public.migration_rollback_probe') AS probe,
      EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE filename = '0002_rollback_probe.sql'
      ) AS recorded
  `);

  assert.equal(existing.rows[0].probe, null);
  assert.equal(existing.rows[0].recorded, false);

  // SQL intentionally contains an error.
  const sql = `
    CREATE TABLE public.migration_rollback_probe (
      id INTEGER PRIMARY KEY
    );

    SELECT 1 / 0;
  `;

  try {
    fs.writeFileSync(fixturePath, sql, {
      flag: "wx",
    });

    // Execute the actual migration runner.
    const result = spawnSync(
      process.execPath,
      [
        path.resolve(__dirname, "../scripts/migrate.cjs"),
        "apply",
        RUNNER_DATABASE,
      ],
      {
        encoding: "utf8",
        timeout: 15000,
      },
    );

    // The migration must fail.
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);

    assert.match(result.stderr, /division by zero/i);

    // Verify rollback in the SAME database.
    const verification = await runnerPool.query(`
      SELECT
        to_regclass('public.migration_rollback_probe') AS probe,
        EXISTS (
          SELECT 1
          FROM public.schema_migrations
          WHERE filename = '0002_rollback_probe.sql'
        ) AS recorded
    `);

    assert.equal(verification.rows[0].probe, null);
    assert.equal(verification.rows[0].recorded, false);
  } finally {
    // Remove the temporary SQL test fixture.
    fs.rmSync(fixturePath, { force: true });
  }
});


test("organization migration upgrades a populated legacy schema without assigning ownership", async () => {
  // Use a transaction on the baseline-only database, with rollback even on failure.
  const client = await baselinePool.connect();
  try {
    assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name, BASELINE_DATABASE);
    await client.query("BEGIN");
    const legacy = (await client.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ('tenant-fixture@example.invalid','synthetic-only','LEGACY-001','Driver','approved') RETURNING id")).rows[0];
    const vehicle = (await client.query("INSERT INTO public.vehicles(plate_number,make,model,year,assigned_driver_id,status) VALUES ('TENANT-TEST','Test','Test',2020,'LEGACY-001','in use') RETURNING vehicle_id")).rows[0];
    // Apply the actual migration SQL; runner history/idempotence checked separately.
    for (const name of ["0002_vehicle_assignment_history.sql","0003_maintenance_integrity.sql","0004_user_email_identity.sql","0005_organization_foundation.sql"]) {
      await client.query(fs.readFileSync(path.resolve(__dirname,"../database/migrations",name),"utf8"));
    }
    assert.equal((await client.query("SELECT count(*)::int AS n FROM public.organizations")).rows[0].n,0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM public.organization_memberships")).rows[0].n,0);
    assert.equal((await client.query("SELECT assigned_driver_id FROM public.vehicles WHERE vehicle_id=$1",[vehicle.vehicle_id])).rows[0].assigned_driver_id,"LEGACY-001");
    assert.equal((await client.query("SELECT employee_id FROM public.users WHERE id=$1",[legacy.id])).rows[0].employee_id,"LEGACY-001");
    const a=(await client.query("INSERT INTO public.organizations(display_name,slug) VALUES ('Sample A','sample-a') RETURNING organization_id")).rows[0].organization_id;
    const b=(await client.query("INSERT INTO public.organizations(display_name,slug) VALUES ('Sample B','sample-b') RETURNING organization_id")).rows[0].organization_id;
    const other=(await client.query("INSERT INTO public.users(email,password) VALUES ('tenant-other@example.invalid','synthetic-only') RETURNING id")).rows[0].id;
    await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-001','Driver','approved'),($3,$4,'EMP-001','Driver','approved')",[a,legacy.id,b,other]);
    const reject = async (sql,params,code) => {
      await client.query("SAVEPOINT constraint_probe");
      try {await assert.rejects(client.query(sql,params),error=>error.code===code);}
      finally {await client.query("ROLLBACK TO SAVEPOINT constraint_probe");await client.query("RELEASE SAVEPOINT constraint_probe");}
    };
    await reject("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id) VALUES ($1,$2,'EMP-001')",[a,other],"23505");
    await reject("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id) VALUES ($1,$2,'EMP-002')",[a,legacy.id],"23505");
    await reject("INSERT INTO public.organization_memberships(organization_id,user_id,status) VALUES ($1,$2,'approved')",[b,legacy.id],"23514");
    await reject("INSERT INTO public.organization_memberships(organization_id,user_id) VALUES (-1,$1)",[legacy.id],"23503");
    await reject("INSERT INTO public.organizations(display_name,slug) VALUES ('Duplicate','sample-a')",[],"23505");
    await reject("INSERT INTO public.organizations(display_name,slug) VALUES ('Invalid','Invalid Slug')",[],"23514");
    await reject("INSERT INTO public.organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'superuser')",[b,legacy.id],"23514");
  } finally {
    try {await client.query("ROLLBACK");} finally {client.release();}
  }
});
test("organization migration is recorded and runner reapplication is idempotent",async()=>{
  const database="fleet_master_assignment_test";
  const pool=new Pool({...databaseConfig,database});
  try {
    assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
    const before=(await pool.query("SELECT filename,checksum FROM public.schema_migrations ORDER BY filename")).rows;
    assert.ok(before.some(row=>row.filename==="0005_organization_foundation.sql"));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.organizations")).rows[0].n,0);
    const result=spawnSync(process.execPath,[path.resolve(__dirname,"../scripts/migrate.cjs"),"apply",database],{encoding:"utf8",timeout:15000});
    assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Applied: 0/);
    assert.deepEqual((await pool.query("SELECT filename,checksum FROM public.schema_migrations ORDER BY filename")).rows,before);
  } finally {await pool.end();}
});


test("ownership inventory uses a read-only snapshot and reports unresolved ownership", async()=>{
 const database="fleet_master_assignment_test";
 const pool=new Pool({...databaseConfig,database});
 const client=await pool.connect();
 try{
  const {inventory}=require("../scripts/ownership-inventory.cjs");
  const before=(await client.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n;
  const report=await inventory(client,database);
  assert.equal(report.counts.users,before);
  assert.equal(report.ownershipVerified,false);
  assert.equal(report.requiresReviewedMapping,true);
  assert.equal(report.vehicleOwnershipUnresolved,report.counts.vehicles);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n,before);
  await assert.rejects(inventory(client,"production"),/Target not permitted/);
  await assert.rejects(inventory(client,"fleet_master_admin_test"),/Unexpected database/);
 }finally{client.release();await pool.end();}
});


test("ownership dry run reads real database without creating organizations or memberships",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database});
 const client=await pool.connect();
 try{
  const {dryRun}=require("../scripts/validate-ownership-mapping.cjs");
  const before=(await client.query("SELECT count(*)::int AS n FROM public.organization_memberships")).rows[0].n;
  const report=await dryRun(client,database,{version:1,reviewReference:"synthetic",users:[],vehicles:[]});
  assert.equal(report.writeAuthorized,false);
  assert.equal(report.ownershipVerified,false);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.organization_memberships")).rows[0].n,before);
  await assert.rejects(dryRun(client,"fleet_master_staging",{}),/Target not permitted/);
 }finally{client.release();await pool.end();}
});


test("tenant relationship migration preserves legacy data and rejects cross-organization scoped links",async()=>{
 const client=await baselinePool.connect();
 try{
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,BASELINE_DATABASE);
  await client.query("BEGIN");
  const u=(await client.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ('scope-test@example.invalid','synthetic-only','SCOPE-001','Driver','approved') RETURNING id")).rows[0].id;
  const v=(await client.query("INSERT INTO public.vehicles(plate_number,make,model,year,assigned_driver_id,status) VALUES ('SCOPE-TEST','Test','Test',2020,'SCOPE-001','in use') RETURNING vehicle_id")).rows[0].vehicle_id;
  for(const name of ["0002_vehicle_assignment_history.sql","0003_maintenance_integrity.sql","0004_user_email_identity.sql","0005_organization_foundation.sql","0006_tenant_relationships.sql"])await client.query(fs.readFileSync(path.resolve(__dirname,"../database/migrations",name),"utf8"));
  assert.deepEqual((await client.query("SELECT organization_id,assigned_membership_id,assigned_driver_id FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0],{organization_id:null,assigned_membership_id:null,assigned_driver_id:"SCOPE-001"});
  const a=(await client.query("INSERT INTO public.organizations(display_name,slug) VALUES ('Scope A','scope-a') RETURNING organization_id")).rows[0].organization_id;
  const b=(await client.query("INSERT INTO public.organizations(display_name,slug) VALUES ('Scope B','scope-b') RETURNING organization_id")).rows[0].organization_id;
  const ma=(await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'SCOPE-001','Driver','approved') RETURNING membership_id",[a,u])).rows[0].membership_id;
  const mb=(await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'SCOPE-001','Driver','approved') RETURNING membership_id",[b,u])).rows[0].membership_id;
  const reject=async(sql,args,code)=>{await client.query("SAVEPOINT scope_probe");try{await assert.rejects(client.query(sql,args),e=>e.code===code);}finally{await client.query("ROLLBACK TO SAVEPOINT scope_probe");await client.query("RELEASE SAVEPOINT scope_probe");}};
  await reject("UPDATE public.vehicles SET assigned_membership_id=$1 WHERE vehicle_id=$2",[ma,v],"23514");
  await reject("UPDATE public.vehicles SET organization_id=$1,assigned_membership_id=$2 WHERE vehicle_id=$3",[a,mb,v],"23503");
  await client.query("UPDATE public.vehicles SET organization_id=$1,assigned_membership_id=$2 WHERE vehicle_id=$3",[a,ma,v]);
  await reject("UPDATE public.vehicle_assignment_history SET organization_id=$1,driver_membership_id=$2 WHERE vehicle_id=$3",[b,mb,v],"23503");
  await reject("UPDATE public.vehicle_assignment_history SET organization_id=$1,driver_membership_id=$2 WHERE vehicle_id=$3",[a,mb,v],"23503");
  await client.query("UPDATE public.vehicle_assignment_history SET organization_id=$1,driver_membership_id=$2 WHERE vehicle_id=$3",[a,ma,v]);
  const session=require("node:crypto").randomUUID();
  await client.query("INSERT INTO public.user_sessions(id,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",[session,u]);
  await reject("UPDATE public.user_sessions SET organization_id=$1 WHERE id=$2",[a,session],"23514");
  await reject("UPDATE public.user_sessions SET organization_id=$1,membership_id=$2 WHERE id=$3",[a,mb,session],"23503");
  await client.query("UPDATE public.user_sessions SET organization_id=$1,membership_id=$2 WHERE id=$3",[a,ma,session]);
  const other=(await client.query("INSERT INTO public.users(email,password) VALUES ('scope-other@example.invalid','synthetic-only') RETURNING id")).rows[0].id;
  await reject("UPDATE public.user_sessions SET user_id=$1 WHERE id=$2",[other,session],"23503");
  assert.equal((await client.query("SELECT organization_id FROM public.vehicle_assignment_history WHERE vehicle_id=$1",[v])).rows[0].organization_id,a);
 }finally{try{await client.query("ROLLBACK");}finally{client.release();}}
});
test("tenant relationship migration recorded and legacy rows remain unscoped",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database});
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  const before=(await pool.query("SELECT filename,checksum FROM public.schema_migrations ORDER BY filename")).rows;
  assert.ok(before.some(r=>r.filename==="0006_tenant_relationships.sql"));
  for(const name of ["vehicles","vehicle_assignment_history","maintenance_records","fuel_budget_proposals","fuel_budget_items","user_sessions"])assert.equal((await pool.query("SELECT count(*)::int AS n FROM public."+name+" WHERE organization_id IS NOT NULL")).rows[0].n,0);
  const result=spawnSync(process.execPath,[path.resolve(__dirname,"../scripts/migrate.cjs"),"apply",database],{encoding:"utf8",timeout:15000});
  assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Applied: 0/);
  assert.deepEqual((await pool.query("SELECT filename,checksum FROM public.schema_migrations ORDER BY filename")).rows,before);
 }finally{await pool.end();}
});


test("ownership backfill rehearsal applies scoped links and always rolls back",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database});
 const client=await pool.connect();
 const tag=require("node:crypto").randomUUID();
 let org,user,vehicle;
 try{
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,database);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n,0);
  org=(await client.query("INSERT INTO public.organizations(display_name,slug) VALUES ('Rehearsal',$1) RETURNING organization_id",[tag])).rows[0].organization_id;
  user=(await client.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ($1,'synthetic-only',$2,'Driver','approved') RETURNING id",[tag+"@example.invalid",tag])).rows[0].id;
  vehicle=(await client.query("INSERT INTO public.vehicles(plate_number,make,model,year,assigned_driver_id,status) VALUES ('REHEARSE-TEST','Test','Test',2020,$1,'in use') RETURNING vehicle_id",[tag])).rows[0].vehicle_id;
  await client.query("INSERT INTO public.vehicle_assignment_history(vehicle_id,driver_employee_id) VALUES ($1,$2)",[vehicle,tag]);
  const mapping={version:1,reviewReference:"synthetic",users:[{id:String(user),organizationId:org}],vehicles:[{id:String(vehicle),organizationId:org}]};
  const {rehearseBackfill}=require("../database/ownership-backfill.cjs");
  await assert.rejects(rehearseBackfill(client,database,mapping),/Reviewed membership missing/);
  await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,'Driver','approved')",[org,user,tag]);
  const result=await rehearseBackfill(client,database,mapping);
  assert.equal(result.committed,false);assert.equal(result.counts.vehicles,1);assert.equal(result.counts.assignments,1);
  assert.equal((await client.query("SELECT organization_id FROM public.vehicles WHERE vehicle_id=$1",[vehicle])).rows[0].organization_id,null);
  assert.equal((await client.query("SELECT organization_id FROM public.vehicle_assignment_history WHERE vehicle_id=$1",[vehicle])).rows[0].organization_id,null);
  await assert.rejects(rehearseBackfill(client,"fleet_master_staging",mapping),/not permitted/);
 }finally{
  if(vehicle){await client.query("DELETE FROM public.vehicle_assignment_history WHERE vehicle_id=$1",[vehicle]);await client.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[vehicle]);}
  if(user){await client.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);await client.query("DELETE FROM public.users WHERE id=$1",[user]);}
  if(org)await client.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);
  client.release();await pool.end();
 }
});

test("organization context binds session, user, company and live membership without legacy fallback",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database});
 const client=await pool.connect();
 try{
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,database);
  await client.query("BEGIN");
  const tag=require("node:crypto").randomUUID();
  const {resolveOrganizationContext}=require("../src/middleware/organization-context.js");
  const u=(await client.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"@example.invalid"])).rows[0].id;
  const other=(await client.query("INSERT INTO public.users(email,password,status) VALUES ($1,'synthetic-only','approved') RETURNING id",["other-"+tag+"@example.invalid"])).rows[0].id;
  const a=(await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Context A',$1,'active') RETURNING organization_id",[tag+"-a"])).rows[0].organization_id;
  const b=(await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Context B',$1,'active') RETURNING organization_id",[tag+"-b"])).rows[0].organization_id;
  const ma=(await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-001','Driver','approved') RETURNING membership_id",[a,u])).rows[0].membership_id;
  await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-001','Finance Manager','approved')",[b,u]);
  const sid=require("node:crypto").randomUUID(),identity={userId:u,sid,role:"admin"};
  await client.query("INSERT INTO public.user_sessions(id,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",[sid,u]);
  const resolve=()=>resolveOrganizationContext(client,identity,a);
  assert.equal(await resolve(),null);
  await client.query("UPDATE public.user_sessions SET organization_id=$1,membership_id=$2 WHERE id=$3",[a,ma,sid]);
  assert.deepEqual(await resolve(),{organizationId:a,membershipId:ma,userId:u,employeeId:"EMP-001",role:"Driver"});
  assert.equal(await resolveOrganizationContext(client,identity,b),null);
  assert.equal(await resolveOrganizationContext(client,{...identity,userId:other},a),null);
  await client.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[ma]);
  assert.equal((await resolve()).role,"Finance Manager");
  await client.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[ma]);assert.equal(await resolve(),null);
  await client.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[ma]);
  await client.query("UPDATE public.organizations SET status='suspended' WHERE organization_id=$1",[a]);assert.equal(await resolve(),null);
  await client.query("UPDATE public.organizations SET status='active' WHERE organization_id=$1",[a]);
  await client.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[u]);assert.equal(await resolve(),null);
  await client.query("UPDATE public.users SET status='approved' WHERE id=$1",[u]);
  await client.query("UPDATE public.user_sessions SET last_activity_at=now()-interval '11 minutes' WHERE id=$1",[sid]);assert.equal(await resolve(),null);
  await client.query("UPDATE public.user_sessions SET last_activity_at=now(),expires_at=now()-interval '1 second' WHERE id=$1",[sid]);assert.equal(await resolve(),null);
  await client.query("UPDATE public.user_sessions SET expires_at=now()+interval '1 hour',revoked_at=now() WHERE id=$1",[sid]);assert.equal(await resolve(),null);
 }finally{try{await client.query("ROLLBACK");}finally{client.release();await pool.end();}}
});

test("organization session creation binds verified membership and denies unauthorized organizations",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database}),client=await pool.connect();
 try{
  assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,database);
  await client.query("BEGIN");
  const tag=require("node:crypto").randomUUID();
  const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
  const {resolveOrganizationContext}=require("../src/middleware/organization-context.js");
  const u=(await client.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"@example.invalid"])).rows[0].id;
  const a=(await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Session A',$1,'active') RETURNING organization_id",[tag+"-a"])).rows[0].organization_id;
  const b=(await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Session B',$1,'active') RETURNING organization_id",[tag+"-b"])).rows[0].organization_id;
  const ma=(await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-001','Driver','approved') RETURNING membership_id",[a,u])).rows[0].membership_id;
  const create=organizationId=>createOrganizationSession(client,{verifiedUserId:u,organizationId,deviceInfo:"synthetic"});
  assert.equal(await create(b),null);
  const session=await create(a);
  assert.equal(session.role,"Driver");assert.equal(session.membershipId,ma);
  assert.equal((await resolveOrganizationContext(client,{userId:u,sid:session.sid},a)).role,"Driver");
  assert.equal(await resolveOrganizationContext(client,{userId:u,sid:session.sid},b),null);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id=$1",[u])).rows[0].n,1);
  await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-001','Finance Manager','approved')",[b,u]);
  const second=await create(b);assert.equal(second.role,"Finance Manager");assert.notEqual(second.sid,session.sid);
  assert.equal(await resolveOrganizationContext(client,{userId:u,sid:second.sid},a),null);
  await client.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[ma]);assert.equal(await create(a),null);
  await client.query("UPDATE public.organizations SET status='suspended' WHERE organization_id=$1",[b]);assert.equal(await create(b),null);
  await client.query("UPDATE public.organizations SET status='active' WHERE organization_id=$1",[b]);
  await client.query("UPDATE public.users SET status='deactivated' WHERE id=$1",[u]);assert.equal(await create(b),null);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id=$1",[u])).rows[0].n,2);
 }finally{try{await client.query("ROLLBACK");}finally{client.release();await pool.end();}}
});

test("tenant transaction serializes revocation, rolls back work and clears pooled context",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:1}),revoker=new Pool({...databaseConfig,database,max:1});
 const {withTenantTransaction,TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const tag=require("node:crypto").randomUUID();let org,user,membership;
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  org=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Transaction test',$1,'active') RETURNING organization_id",[tag])).rows[0].organization_id;
  user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"@example.invalid"])).rows[0].id;
  membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-1','Driver','approved') RETURNING membership_id",[org,user])).rows[0].membership_id;
  const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:org});
  const args={identity:{userId:user,sid:session.sid},organizationId:org,allowedRoles:["Driver"]};
  await assert.rejects(withTenantTransaction(pool,{...args,allowedRoles:["admin"]},()=>{throw Error("Unexpected work");}),TenantAccessDenied);
  await assert.rejects(withTenantTransaction(pool,args,async(client)=>{
   await client.query("UPDATE public.organizations SET display_name='Rolled back' WHERE organization_id=$1",[org]);throw Error("probe rollback");
  }),/probe rollback/);
  assert.equal((await pool.query("SELECT display_name FROM public.organizations WHERE organization_id=$1",[org])).rows[0].display_name,"Transaction test");
  await withTenantTransaction(pool,args,async(client,context)=>{
   assert.equal(context.role,"Driver");
   assert.equal((await client.query("SELECT current_setting('fmr.organization_id') AS id")).rows[0].id,org);
   const other=await revoker.connect();
   try{
    await other.query("BEGIN");await other.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(other.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[membership]),e=>e.code==="55P03");
   }finally{try{await other.query("ROLLBACK");}finally{other.release();}}
  });
  const after=(await pool.query("SELECT current_setting('fmr.organization_id',true) AS org,current_setting('fmr.membership_id',true) AS member")).rows[0];
  assert.ok(!after.org&&!after.member);
  await revoker.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[membership]);
  await assert.rejects(withTenantTransaction(pool,args,()=>{throw Error("Unexpected work");}),TenantAccessDenied);
 }finally{
  try{if(user){await pool.query("DELETE FROM public.user_sessions WHERE user_id=$1",[user]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);await pool.query("DELETE FROM public.users WHERE id=$1",[user]);}if(org)await pool.query("DELETE FROM public.organizations WHERE organization_id=$1",[org]);}finally{await Promise.all([pool.end(),revoker.end()]);}
 }
});

test("tenant vehicle services isolate companies, roles and registration ownership",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:1});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {listTenantVehicles,getTenantVehicle,createTenantVehicle,VehicleConflictError}=require("../src/modules/vehicles/tenant-vehicle.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID();const orgs=[],users=[],ids=[];
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function setup(suffix,role){
   const org=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Vehicle test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(org);
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid"])).rows[0].id;users.push(user);
   await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,'EMP-1',$3,'approved')",[org,user,role]);
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:org});
   return {identity:{userId:user,sid:session.sid},organizationId:org};
  }
  const a=await setup("a","Fleet Manager"),b=await setup("b","Fleet Manager"),driver=await setup("d","Driver");
  const sample={plate_number:"T"+tag.slice(0,12),make:"Toyota",model:"Test",year:2022,current_odometer:100};
  const first=await createTenantVehicle(pool,a,{...sample,organization_id:b.organizationId,status:"in use",assigned_membership_id:"1"});ids.push(first.vehicle_id);
  assert.equal(first.status,"available");
  const second=await createTenantVehicle(pool,b,{...sample,plate_number:sample.plate_number+"B"});ids.push(second.vehicle_id);
  const third=await createTenantVehicle(pool,a,{...sample,plate_number:sample.plate_number+"C"});ids.push(third.vehicle_id);
  const legacy=(await pool.query("INSERT INTO public.vehicles(plate_number,make,model,year) VALUES ($1,'Test','Test',2022) RETURNING vehicle_id",[sample.plate_number+"L"])).rows[0].vehicle_id;ids.push(legacy);
  const page=await listTenantVehicles(pool,a,{limit:1});assert.deepEqual(page.vehicles.map(v=>v.vehicle_id),[first.vehicle_id]);assert.equal(page.nextCursor,first.vehicle_id);
  const next=await listTenantVehicles(pool,a,{after:page.nextCursor,limit:1});assert.deepEqual(next.vehicles.map(v=>v.vehicle_id),[third.vehicle_id]);assert.equal(next.nextCursor,null);
  assert.deepEqual((await listTenantVehicles(pool,b)).vehicles.map(v=>v.vehicle_id),[second.vehicle_id]);
  assert.equal(await getTenantVehicle(pool,a,second.vehicle_id),null);assert.equal(await getTenantVehicle(pool,a,legacy),null);
  assert.equal((await getTenantVehicle(pool,a,first.vehicle_id)).assigned_membership_id,null);
  await assert.rejects(listTenantVehicles(pool,driver),TenantAccessDenied);
  await assert.rejects(createTenantVehicle(pool,driver,sample),TenantAccessDenied);
  await assert.rejects(listTenantVehicles(pool,{...a,organizationId:b.organizationId}),TenantAccessDenied);
  await assert.rejects(createTenantVehicle(pool,b,sample),VehicleConflictError);
 }finally{
  try{if(ids.length)await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[ids]);if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("tenant employee directories enforce company and role boundaries",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:1});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {listTenantEmployees,listTenantDrivers,getTenantEmployee,getOwnTenantMembership}=require("../src/modules/accounts/tenant-employee.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[];
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function organization(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Employee test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(org,suffix,role,status="approved",accountStatus="approved",employeeId=suffix){
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status,firstname,lastname) VALUES ($1,'synthetic-only','admin',$2,'Sample',$3) RETURNING id",[tag+"-"+suffix+"@example.invalid",accountStatus,suffix])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,$5) RETURNING membership_id",[org,user,employeeId,role,status])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:org});
   return {membership,access:{identity:{userId:user,sid:session?.sid},organizationId:org}};
  }
  const a=await organization("a"),b=await organization("b");
  const admin=await member(a,"admin","admin"),fleet=await member(a,"fleet","Fleet Manager");
  const driver=await member(a,"driver","Driver","approved","approved","DR-1");
  const pending=await member(a,"pending","Driver","pending");
  const inactive=await member(a,"inactive","Driver","approved","deactivated");
  const finance=await member(a,"finance","Finance Manager");
  const other=await member(b,"other","Driver","approved","approved","DR-1");
  const adminPage=await listTenantEmployees(pool,admin.access,{limit:2});
  assert.deepEqual(adminPage.employees.map(e=>e.membership_id),[admin.membership,fleet.membership]);assert.equal(adminPage.nextCursor,fleet.membership);
  const remaining=await listTenantEmployees(pool,admin.access,{after:adminPage.nextCursor});
  assert.deepEqual(remaining.employees.map(e=>e.membership_id),[driver.membership,pending.membership,inactive.membership,finance.membership]);
  const drivers=(await listTenantDrivers(pool,fleet.access)).employees;
  assert.deepEqual(drivers.map(e=>e.membership_id),[driver.membership]);
  assert.deepEqual(Object.keys(drivers[0]).sort(),["employee_id","firstname","lastname","membership_id","role","status"]);
  assert.equal(await getTenantEmployee(pool,admin.access,other.membership),null);
  assert.equal(await getTenantEmployee(pool,fleet.access,finance.membership),null);
  assert.equal(await getTenantEmployee(pool,fleet.access,pending.membership),null);
  assert.equal(await getTenantEmployee(pool,fleet.access,inactive.membership),null);
  assert.equal(await getTenantEmployee(pool,fleet.access,other.membership),null);
  assert.equal((await getTenantEmployee(pool,admin.access,inactive.membership)).account_status,"deactivated");
  assert.equal((await getOwnTenantMembership(pool,driver.access)).membership_id,driver.membership);
  assert.equal((await getOwnTenantMembership(pool,finance.access)).role,"Finance Manager");
  await assert.rejects(listTenantEmployees(pool,fleet.access),TenantAccessDenied);
  await assert.rejects(listTenantDrivers(pool,driver.access),TenantAccessDenied);
  await assert.rejects(getTenantEmployee(pool,finance.access,driver.membership),TenantAccessDenied);
  await assert.rejects(getOwnTenantMembership(pool,{...driver.access,organizationId:b}),TenantAccessDenied);
 }finally{
  try{if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("tenant assignments preserve scoped history and reject cross-company and stale requests",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:3});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {assignTenantVehicle,unassignTenantVehicle}=require("../src/modules/assignments/tenant-assignment.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 const fails=code=>error=>error.code===code;
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Assignment test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role,status="approved"){
   const legacy=tag+"-"+suffix;
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ($1,'synthetic-only',$2,'admin','approved') RETURNING id",[legacy+"@example.invalid",legacy])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,$5) RETURNING membership_id",[o,user,suffix,role,status])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {membership,legacy,access:{identity:{userId:user,sid:session?.sid},organizationId:o}};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"T"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b");
  const fleet=await member(a,"fleet","Fleet Manager"),driver=await member(a,"driver","Driver"),other=await member(b,"other","Driver"),pending=await member(a,"pending","Driver","pending");
  const v=await vehicle(a,"A"),v2=await vehicle(a,"C"),foreign=await vehicle(b,"B");
  await assert.rejects(assignTenantVehicle(pool,fleet.access,v,other.membership),fails("NOT_FOUND"));
  await assert.rejects(assignTenantVehicle(pool,fleet.access,foreign,driver.membership),fails("NOT_FOUND"));
  await assert.rejects(assignTenantVehicle(pool,fleet.access,v,pending.membership),fails("NOT_FOUND"));
  await assert.rejects(assignTenantVehicle(pool,driver.access,v,driver.membership),TenantAccessDenied);
  const first=await assignTenantVehicle(pool,fleet.access,v,driver.membership);
  assert.equal(first.status,"in use");assert.equal(first.assigned_membership_id,driver.membership);
  assert.deepEqual((await pool.query("SELECT organization_id,driver_membership_id,driver_employee_id FROM public.vehicle_assignment_history WHERE assignment_id=$1",[first.assignment_id])).rows[0],{organization_id:a,driver_membership_id:driver.membership,driver_employee_id:driver.legacy});
  await assert.rejects(assignTenantVehicle(pool,fleet.access,v2,driver.membership),fails("ASSIGNMENT_CONFLICT"));
  await assert.rejects(unassignTenantVehicle(pool,fleet.access,foreign,first.assignment_id),fails("NOT_FOUND"));
  assert.equal((await unassignTenantVehicle(pool,fleet.access,v,first.assignment_id)).status,"available");
  const second=await assignTenantVehicle(pool,fleet.access,v,driver.membership);
  await assert.rejects(unassignTenantVehicle(pool,fleet.access,v,first.assignment_id),fails("ASSIGNMENT_CONFLICT"));
  assert.equal((await pool.query("SELECT assigned_membership_id FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0].assigned_membership_id,driver.membership);
  await unassignTenantVehicle(pool,fleet.access,v,second.assignment_id);
  const race=await Promise.allSettled([assignTenantVehicle(pool,fleet.access,v,driver.membership),assignTenantVehicle(pool,fleet.access,v2,driver.membership)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.filter(r=>r.status==="rejected"&&r.reason.code==="ASSIGNMENT_CONFLICT").length,1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.vehicle_assignment_history WHERE organization_id=$1 AND driver_membership_id=$2 AND unassigned_at IS NULL",[a,driver.membership])).rows[0].n,1);
 }finally{
  try{if(vehicles.length){await pool.query("DELETE FROM public.vehicle_assignment_history WHERE vehicle_id=ANY($1::int[])",[vehicles]);await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);}if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("tenant safety withdrawal closes custody without spending authorization and isolates history",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:2});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {assignTenantVehicle}=require("../src/modules/assignments/tenant-assignment.service.js");
 const {listTenantMaintenance,withdrawUnsafeVehicle}=require("../src/modules/maintenance/tenant-maintenance.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  assert.ok((await pool.query("SELECT filename FROM public.schema_migrations WHERE filename='0007_vehicle_safety_withdrawals.sql'")).rowCount===1);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Safety test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const legacy=tag+"-"+suffix;
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ($1,'synthetic-only',$2,'admin','approved') RETURNING id",[legacy+"@example.invalid",legacy])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {membership,access:{identity:{userId:user,sid:session.sid},organizationId:o}};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"S"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),driver=await member(a,"driver","Driver");
  const v=await vehicle(a,"A"),available=await vehicle(a,"C"),foreign=await vehicle(b,"B");
  const assignment=await assignTenantVehicle(pool,fleet.access,v,driver.membership);
  await assert.rejects(withdrawUnsafeVehicle(pool,fleet.access,foreign,"Sample defect"),e=>e.code==="NOT_FOUND");
  await assert.rejects(withdrawUnsafeVehicle(pool,driver.access,v,"Sample defect"),TenantAccessDenied);
  await assert.rejects(listTenantMaintenance(pool,fleet.access,foreign),e=>e.code==="NOT_FOUND");
  const event=await withdrawUnsafeVehicle(pool,fleet.access,v,"Sample unsafe condition");
  assert.equal(event.status,"out of service");assert.equal(event.closed_assignment_id,assignment.assignment_id);
  assert.deepEqual((await pool.query("SELECT assigned_driver_id,assigned_membership_id FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0],{assigned_driver_id:null,assigned_membership_id:null});
  const history=(await pool.query("SELECT unassigned_at,unassignment_reason FROM public.vehicle_assignment_history WHERE assignment_id=$1",[assignment.assignment_id])).rows[0];
  assert.ok(history.unassigned_at);assert.equal(history.unassignment_reason,"safety withdrawal");
  const stored=(await pool.query("SELECT organization_id,recorded_by_membership_id,reason,previous_status FROM public.vehicle_safety_withdrawals WHERE withdrawal_id=$1",[event.withdrawal_id])).rows[0];
  assert.deepEqual(stored,{organization_id:a,recorded_by_membership_id:fleet.membership,reason:"Sample unsafe condition",previous_status:"in use"});
  assert.deepEqual(await listTenantMaintenance(pool,fleet.access,v),{records:[],nextCursor:null});
  await assert.rejects(withdrawUnsafeVehicle(pool,fleet.access,v,"Duplicate"),e=>e.code==="MAINTENANCE_CONFLICT");
  assert.equal((await withdrawUnsafeVehicle(pool,fleet.access,available,"Sample defect")).closed_assignment_id,null);
  assert.equal((await pool.query("SELECT status FROM public.vehicles WHERE vehicle_id=$1",[foreign])).rows[0].status,"available");
 }finally{
  try{if(vehicles.length){await pool.query("DELETE FROM public.vehicle_safety_withdrawals WHERE vehicle_id=ANY($1::int[])",[vehicles]);await pool.query("DELETE FROM public.vehicle_assignment_history WHERE vehicle_id=ANY($1::int[])",[vehicles]);await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);}if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("maintenance finance enforces same-company approval, exact amounts and separation of duties",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:3});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {submitMaintenanceBudget,decideMaintenanceBudget,listMaintenanceBudgets}=require("../src/modules/maintenance/maintenance-finance.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Finance test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid"])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {membership,access:{identity:{userId:user,sid:session.sid},organizationId:o}};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"F"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),finance=await member(a,"finance","Finance Manager"),foreign=await member(b,"foreign","Finance Manager");
  const v=await vehicle(a,"A"),other=await vehicle(b,"B"),input={vehicle_id:v,requested_amount:"150000.25",justification:"Synthetic repair estimate"};
  await assert.rejects(submitMaintenanceBudget(pool,fleet.access,{...input,vehicle_id:other}),e=>e.code==="NOT_FOUND");
  await assert.rejects(submitMaintenanceBudget(pool,finance.access,input),TenantAccessDenied);
  const request=await submitMaintenanceBudget(pool,fleet.access,{...input,organization_id:b,status:"approved"});
  assert.equal(request.status,"submitted");assert.equal(request.requested_amount,"150000.25");assert.equal(request.requested_by_membership_id,fleet.membership);
  const decision={decision:"approved",approved_amount:"120000.10",decision_note:"Synthetic approval"};
  await assert.rejects(decideMaintenanceBudget(pool,foreign.access,request.request_id,decision),e=>e.code==="NOT_FOUND");
  await assert.rejects(decideMaintenanceBudget(pool,fleet.access,request.request_id,decision),TenantAccessDenied);
  await assert.rejects(decideMaintenanceBudget(pool,finance.access,request.request_id,{...decision,approved_amount:"150000.26"}),e=>e.code==="INVALID_INPUT");
  // Role change does not permit the requester to approve their own request.
  await pool.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[fleet.membership]);
  await assert.rejects(decideMaintenanceBudget(pool,fleet.access,request.request_id,decision),e=>e.code==="FINANCIAL_CONFLICT");
  await pool.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[fleet.membership]);
  const race=await Promise.allSettled([decideMaintenanceBudget(pool,finance.access,request.request_id,decision),decideMaintenanceBudget(pool,finance.access,request.request_id,decision)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.filter(r=>r.status==="rejected"&&r.reason.code==="FINANCIAL_CONFLICT").length,1);
  const approved=race.find(r=>r.status==="fulfilled").value;
  assert.equal(approved.approved_amount,"120000.10");assert.equal(approved.decided_by_membership_id,finance.membership);
  const next=await submitMaintenanceBudget(pool,fleet.access,input);
  const rejected=await decideMaintenanceBudget(pool,finance.access,next.request_id,{decision:"rejected",decision_note:"Synthetic rejection"});
  assert.equal(rejected.status,"rejected");assert.equal(rejected.approved_amount,null);
  const page=await listMaintenanceBudgets(pool,finance.access,{limit:1});assert.equal(page.requests[0].request_id,request.request_id);assert.equal(page.nextCursor,request.request_id);
  assert.equal((await listMaintenanceBudgets(pool,fleet.access,{after:page.nextCursor})).requests[0].request_id,next.request_id);
  assert.deepEqual(await listMaintenanceBudgets(pool,foreign.access),{requests:[],nextCursor:null});
  assert.equal((await pool.query("SELECT status FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0].status,"available");
 }finally{
  try{if(orgs.length)await pool.query("DELETE FROM public.maintenance_financial_requests WHERE organization_id=ANY($1::bigint[])",[orgs]);if(vehicles.length)await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("approved maintenance execution is vehicle scoped, single use and records no spending",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:3});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {submitMaintenanceBudget,decideMaintenanceBudget}=require("../src/modules/maintenance/maintenance-finance.service.js");
 const {startAuthorizedMaintenance}=require("../src/modules/maintenance/authorized-maintenance.service.js");
 const {withdrawUnsafeVehicle}=require("../src/modules/maintenance/tenant-maintenance.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 const fails=code=>e=>e.code===code;
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Execution test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid"])).rows[0].id;users.push(user);
   await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved')",[o,user,suffix,role]);
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {identity:{userId:user,sid:session.sid},organizationId:o};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year,current_odometer) VALUES ($1,$2,'Test','Test',2022,100) RETURNING vehicle_id",[o,"E"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),finance=await member(a,"finance","Finance Manager"),foreign=await member(b,"foreign","Fleet Manager");
  const v=await vehicle(a,"A"),other=await vehicle(a,"C"),outside=await vehicle(b,"B");
  const request=await submitMaintenanceBudget(pool,fleet,{vehicle_id:v,requested_amount:"1000.00",justification:"Synthetic brake repair"});
  const input={odometer_reading:101,cost:"999999",description:"Unapproved substituted scope"};
  await assert.rejects(startAuthorizedMaintenance(pool,fleet,v,request.request_id,input),fails("MAINTENANCE_CONFLICT"));
  await decideMaintenanceBudget(pool,finance,request.request_id,{decision:"approved",approved_amount:"900.50",decision_note:"Synthetic approval"});
  await assert.rejects(startAuthorizedMaintenance(pool,fleet,other,request.request_id,input),fails("NOT_FOUND"));
  await assert.rejects(startAuthorizedMaintenance(pool,foreign,outside,request.request_id,input),fails("NOT_FOUND"));
  await assert.rejects(startAuthorizedMaintenance(pool,finance,v,request.request_id,input),TenantAccessDenied);
  await assert.rejects(startAuthorizedMaintenance(pool,fleet,v,request.request_id,{odometer_reading:99}),fails("MAINTENANCE_CONFLICT"));
  await withdrawUnsafeVehicle(pool,fleet,v,"Synthetic defect");
  const race=await Promise.allSettled([startAuthorizedMaintenance(pool,fleet,v,request.request_id,input),startAuthorizedMaintenance(pool,fleet,v,request.request_id,input)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.filter(r=>r.status==="rejected"&&r.reason.code==="MAINTENANCE_CONFLICT").length,1);
  const result=race.find(r=>r.status==="fulfilled").value;
  assert.equal(result.approved_amount,"900.50");assert.equal(result.maintenance.cost,"0.00");assert.equal(result.vehicle.status,"maintenance");
  const row=(await pool.query("SELECT description,cost,financial_request_id FROM public.maintenance_records WHERE maintenance_id=$1",[result.maintenance.maintenance_id])).rows[0];
  assert.deepEqual(row,{description:"Synthetic brake repair",cost:"0.00",financial_request_id:request.request_id});
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.maintenance_records WHERE financial_request_id=$1",[request.request_id])).rows[0].n,1);
  const {completeAuthorizedMaintenance,confirmAuthorizedMaintenanceReady}=require("../src/modules/maintenance/authorized-maintenance.service.js");
  const mid=result.maintenance.maintenance_id;
  const completion={odometer_reading:102,actual_cost:"800.25",completion_note:"Synthetic repair completed",invoice_reference:"INV-SYNTHETIC"};
  const readiness={safety_confirmed:true,readiness_note:"Synthetic safety check"};
  await assert.rejects(confirmAuthorizedMaintenanceReady(pool,fleet,v,mid,readiness),fails("MAINTENANCE_CONFLICT"));
  await assert.rejects(completeAuthorizedMaintenance(pool,fleet,v,mid,{...completion,actual_cost:"900.51"}),fails("MAINTENANCE_CONFLICT"));
  await assert.rejects(completeAuthorizedMaintenance(pool,fleet,v,mid,{...completion,odometer_reading:100}),fails("MAINTENANCE_CONFLICT"));
  await assert.rejects(completeAuthorizedMaintenance(pool,foreign,outside,mid,completion),fails("NOT_FOUND"));
  await assert.rejects(completeAuthorizedMaintenance(pool,finance,v,mid,completion),TenantAccessDenied);
  const {reconcileMaintenance,listMaintenanceReconciliations}=require("../src/modules/maintenance/maintenance-reconciliation.service.js");
  const review={decision:"accepted",review_note:"Synthetic invoice review"};
  await assert.rejects(reconcileMaintenance(pool,finance,v,mid,review),fails("RECONCILIATION_CONFLICT"));
  const completed=await completeAuthorizedMaintenance(pool,fleet,v,mid,completion);
  assert.equal(completed.maintenance.cost,"800.25");assert.equal(completed.maintenance.status,"completed");assert.equal(completed.vehicle.status,"maintenance");
  await assert.rejects(completeAuthorizedMaintenance(pool,fleet,v,mid,completion),fails("MAINTENANCE_CONFLICT"));
  await assert.rejects(reconcileMaintenance(pool,fleet,v,mid,review),TenantAccessDenied);
  const outsideFinance=await member(b,"foreign-finance","Finance Manager");
  await assert.rejects(reconcileMaintenance(pool,outsideFinance,outside,mid,review),fails("NOT_FOUND"));
  await pool.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE organization_id=$1 AND user_id=$2",[a,fleet.identity.userId]);
  await assert.rejects(reconcileMaintenance(pool,fleet,v,mid,review),fails("RECONCILIATION_CONFLICT"));
  await pool.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE organization_id=$1 AND user_id=$2",[a,fleet.identity.userId]);
  const reviewRace=await Promise.allSettled([reconcileMaintenance(pool,finance,v,mid,{...review,declared_cost:"0.00"}),reconcileMaintenance(pool,finance,v,mid,review)]);
  assert.equal(reviewRace.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(reviewRace.filter(r=>r.status==="rejected"&&r.reason.code==="RECONCILIATION_CONFLICT").length,1);
  const reviewed=reviewRace.find(r=>r.status==="fulfilled").value;
  assert.equal(reviewed.approved_amount,"900.50");assert.equal(reviewed.declared_cost,"800.25");assert.equal(reviewed.remaining_amount,"100.25");
  assert.equal(reviewed.invoice_reference,completion.invoice_reference);
  assert.equal((await pool.query("SELECT status FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0].status,"maintenance");
  assert.equal((await listMaintenanceReconciliations(pool,fleet)).reconciliations[0].reconciliation_id,reviewed.reconciliation_id);
  assert.deepEqual(await listMaintenanceReconciliations(pool,outsideFinance),{reconciliations:[],nextCursor:null});
  const readyRace=await Promise.allSettled([confirmAuthorizedMaintenanceReady(pool,fleet,v,mid,readiness),confirmAuthorizedMaintenanceReady(pool,fleet,v,mid,readiness)]);
  assert.equal(readyRace.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(readyRace.filter(r=>r.status==="rejected"&&r.reason.code==="MAINTENANCE_CONFLICT").length,1);
  assert.equal(readyRace.find(r=>r.status==="fulfilled").value.vehicle.status,"available");
  const evidence=(await pool.query("SELECT completion_note,invoice_reference,readiness_note,completed_by_membership_id,ready_by_membership_id FROM public.maintenance_records WHERE maintenance_id=$1",[mid])).rows[0];
  assert.equal(evidence.completion_note,completion.completion_note);assert.equal(evidence.invoice_reference,completion.invoice_reference);assert.equal(evidence.readiness_note,readiness.readiness_note);assert.ok(evidence.completed_by_membership_id);assert.equal(evidence.completed_by_membership_id,evidence.ready_by_membership_id);
  await assert.rejects(startAuthorizedMaintenance(pool,fleet,v,request.request_id,input),fails("MAINTENANCE_CONFLICT"));
 }finally{
  try{if(orgs.length)await pool.query("DELETE FROM public.maintenance_reconciliations WHERE organization_id=ANY($1::bigint[])",[orgs]);if(vehicles.length){await pool.query("DELETE FROM public.maintenance_records WHERE vehicle_id=ANY($1::int[])",[vehicles]);await pool.query("DELETE FROM public.vehicle_safety_withdrawals WHERE vehicle_id=ANY($1::int[])",[vehicles]);}if(orgs.length)await pool.query("DELETE FROM public.maintenance_financial_requests WHERE organization_id=ANY($1::bigint[])",[orgs]);if(vehicles.length)await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("tenant fuel drafts isolate vehicles, exact costs and finance visibility",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:2});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {createTenantFuelDraft,listTenantFuelBudgets,getTenantFuelBudget}=require("../src/modules/fuel-planning/tenant-fuel.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Fuel test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid"])).rows[0].id;users.push(user);
   await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved')",[o,user,suffix,role]);
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {identity:{userId:user,sid:session.sid},organizationId:o};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"G"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),finance=await member(a,"finance","Finance Manager"),foreign=await member(b,"foreign","Fleet Manager");
  const v=await vehicle(a,"A"),other=await vehicle(b,"B");
  const item={vehicle_id:v,energy_type:"hybrid",requested_litres:"1.25",price_per_litre:"1.01",requested_kwh:"0.25",price_per_kwh:"1.01",is_included:true,estimated_cost:"999999"};
  const input={budget_month:"2027-01",justification:"Synthetic fuel estimate",items:[item]};
  await assert.rejects(createTenantFuelDraft(pool,fleet,{...input,items:[item,{...item,vehicle_id:other}]}),e=>e.code==="NOT_FOUND");
  assert.deepEqual(await listTenantFuelBudgets(pool,fleet),{proposals:[],nextCursor:null});
  await assert.rejects(createTenantFuelDraft(pool,finance,input),TenantAccessDenied);
  const draft=await createTenantFuelDraft(pool,fleet,{...input,organization_id:b,status:"approved"});
  assert.equal(draft.status,"draft");assert.equal(draft.total,"1.52");assert.equal(draft.item_count,1);
  const details=await getTenantFuelBudget(pool,fleet,draft.proposal_id);
  assert.equal(details.items[0].estimated_cost,"1.52");assert.equal(details.items[0].vehicle_id,v);
  assert.equal(await getTenantFuelBudget(pool,foreign,draft.proposal_id),null);
  assert.equal(await getTenantFuelBudget(pool,finance,draft.proposal_id),null);
  assert.deepEqual(await listTenantFuelBudgets(pool,finance),{proposals:[],nextCursor:null});
  assert.deepEqual(await listTenantFuelBudgets(pool,foreign),{proposals:[],nextCursor:null});
  const list=await listTenantFuelBudgets(pool,fleet);assert.equal(list.proposals[0].total,"1.52");
  const stored=(await pool.query("SELECT organization_id,created_by,creator_membership_id FROM public.fuel_budget_proposals WHERE proposal_id=$1",[draft.proposal_id])).rows[0];
  assert.equal(stored.organization_id,a);assert.equal(stored.created_by,fleet.identity.userId);assert.ok(stored.creator_membership_id);
  const {submitTenantFuelBudget,decideTenantFuelBudget}=require("../src/modules/fuel-planning/tenant-fuel.service.js");
  const review={decision:"approved",decision_note:"Synthetic approval"};
  await assert.rejects(decideTenantFuelBudget(pool,finance,draft.proposal_id,review),e=>e.code==="FUEL_BUDGET_CONFLICT");
  await assert.rejects(submitTenantFuelBudget(pool,foreign,draft.proposal_id),e=>e.code==="NOT_FOUND");
  await assert.rejects(submitTenantFuelBudget(pool,finance,draft.proposal_id),TenantAccessDenied);
  const submitted=await submitTenantFuelBudget(pool,fleet,draft.proposal_id);
  assert.equal(submitted.status,"submitted");assert.equal(submitted.submitted_total,"1.52");
  assert.equal((await getTenantFuelBudget(pool,finance,draft.proposal_id)).status,"submitted");
  await assert.rejects(submitTenantFuelBudget(pool,fleet,draft.proposal_id),e=>e.code==="FUEL_BUDGET_CONFLICT");
  await pool.query("UPDATE public.fuel_budget_items SET estimated_cost=2 WHERE proposal_id=$1",[draft.proposal_id]);
  await assert.rejects(decideTenantFuelBudget(pool,finance,draft.proposal_id,review),e=>e.code==="FUEL_BUDGET_CONFLICT");
  await pool.query("UPDATE public.fuel_budget_items SET estimated_cost=1.52 WHERE proposal_id=$1",[draft.proposal_id]);
  await pool.query("UPDATE public.organization_memberships SET role='Finance Manager' WHERE membership_id=$1",[stored.creator_membership_id]);
  await assert.rejects(decideTenantFuelBudget(pool,fleet,draft.proposal_id,review),e=>e.code==="FUEL_BUDGET_CONFLICT");
  await pool.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[stored.creator_membership_id]);
  const foreignFinance=await member(b,"foreign-finance","Finance Manager");
  await assert.rejects(decideTenantFuelBudget(pool,foreignFinance,draft.proposal_id,review),e=>e.code==="NOT_FOUND");
  const race=await Promise.allSettled([decideTenantFuelBudget(pool,finance,draft.proposal_id,review),decideTenantFuelBudget(pool,finance,draft.proposal_id,review)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.filter(r=>r.status==="rejected"&&r.reason.code==="FUEL_BUDGET_CONFLICT").length,1);
  assert.equal((await getTenantFuelBudget(pool,fleet,draft.proposal_id)).status,"approved");
  const second=await createTenantFuelDraft(pool,fleet,input);
  await submitTenantFuelBudget(pool,fleet,second.proposal_id);
  assert.equal((await decideTenantFuelBudget(pool,finance,second.proposal_id,{decision:"rejected",decision_note:"Synthetic rejection"})).status,"rejected");

 }finally{
  try{if(orgs.length){await pool.query("DELETE FROM public.fuel_budget_decisions WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.fuel_budget_submissions WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.fuel_budget_items WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.fuel_budget_proposals WHERE organization_id=ANY($1::bigint[])",[orgs]);}if(vehicles.length)await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("tenant trips bind current custody, reject overlap and isolate driver access",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:3});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {assignTenantVehicle,unassignTenantVehicle}=require("../src/modules/assignments/tenant-assignment.service.js");
 const {createTenantTrip,listTenantTrips,getTenantTrip}=require("../src/modules/trips/tenant-trip.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 const fails=code=>e=>e.code===code;
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Trip test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const legacy=tag+"-"+suffix;
   const user=(await pool.query("INSERT INTO public.users(email,password,employee_id,role,status) VALUES ($1,'synthetic-only',$2,'admin','approved') RETURNING id",[legacy+"@example.invalid",legacy])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});
   return {membership,access:{identity:{userId:user,sid:session.sid},organizationId:o}};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"T"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),driver=await member(a,"driver","Driver"),other=await member(a,"other","Driver"),foreign=await member(b,"foreign","Fleet Manager");
  const v=await vehicle(a,"A"),outside=await vehicle(b,"B");
  const assignment=await assignTenantVehicle(pool,fleet.access,v,driver.membership);
  const plan={vehicle_id:v,driver_membership_id:driver.membership,assignment_id:assignment.assignment_id,purpose:"Synthetic delivery",origin:"Kigali",destination:"Musanze",departure_date:"2027-01-05",return_date:"2027-01-06",estimated_budget:"150000.25"};
  await assert.rejects(createTenantTrip(pool,fleet.access,{...plan,vehicle_id:outside}),fails("NOT_FOUND"));
  await assert.rejects(createTenantTrip(pool,fleet.access,{...plan,driver_membership_id:other.membership}),fails("TRIP_CONFLICT"));
  await assert.rejects(createTenantTrip(pool,driver.access,plan),TenantAccessDenied);
  const race=await Promise.allSettled([createTenantTrip(pool,fleet.access,plan),createTenantTrip(pool,fleet.access,plan)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.filter(r=>r.status==="rejected"&&r.reason.code==="TRIP_CONFLICT").length,1);
  const trip=race.find(r=>r.status==="fulfilled").value;
  assert.equal(trip.status,"planned");assert.equal(trip.estimated_budget,"150000.25");
  assert.equal((await getTenantTrip(pool,driver.access,trip.trip_id)).trip_id,trip.trip_id);
  assert.equal(await getTenantTrip(pool,other.access,trip.trip_id),null);
  assert.equal(await getTenantTrip(pool,foreign.access,trip.trip_id),null);
  assert.deepEqual(await listTenantTrips(pool,other.access),{trips:[],nextCursor:null});
  const next=await createTenantTrip(pool,fleet.access,{...plan,departure_date:"2027-01-07",return_date:"2027-01-07"});
  assert.equal((await listTenantTrips(pool,driver.access,{limit:1})).nextCursor,trip.trip_id);
  assert.equal((await listTenantTrips(pool,driver.access,{after:trip.trip_id})).trips[0].trip_id,next.trip_id);
  const {submitTenantTrip,decideTenantTrip,dispatchTenantTrip}=require("../src/modules/trips/tenant-trip.service.js");
  const finance=await member(a,"finance","Finance Manager");
  assert.equal(await getTenantTrip(pool,finance.access,trip.trip_id),null);
  await assert.rejects(dispatchTenantTrip(pool,fleet.access,trip.trip_id,{safety_confirmed:true,readiness_note:"Synthetic check",starting_odometer:0}),fails("TRIP_CONFLICT"));
  await submitTenantTrip(pool,fleet.access,trip.trip_id);
  assert.equal((await getTenantTrip(pool,finance.access,trip.trip_id)).status,"submitted");
  await assert.rejects(decideTenantTrip(pool,finance.access,trip.trip_id,{decision:"approved",approved_amount:"150000.26",decision_note:"Too high"}),fails("INVALID_INPUT"));
  await assert.rejects(decideTenantTrip(pool,fleet.access,trip.trip_id,{decision:"approved",approved_amount:"100",decision_note:"No"}),TenantAccessDenied);
  const approved=await decideTenantTrip(pool,finance.access,trip.trip_id,{decision:"approved",approved_amount:"120000.10",decision_note:"Synthetic approval"});
  assert.equal(approved.status,"authorized");assert.equal(approved.approved_amount,"120000.10");
  const now=(await pool.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Africa/Kigali','YYYY-MM-DD') AS date")).rows[0].date;
  // A separate trip with a current schedule. Keep the fixture deterministic across dates.
  await pool.query("UPDATE public.trips SET departure_date=$2,return_date=$2 WHERE trip_id=$1",[trip.trip_id,now]);
  const dispatch={safety_confirmed:true,readiness_note:"Synthetic predeparture check",starting_odometer:0};
  const dispatched=await dispatchTenantTrip(pool,fleet.access,trip.trip_id,dispatch);
  assert.equal(dispatched.status,"dispatched");
  await assert.rejects(dispatchTenantTrip(pool,fleet.access,trip.trip_id,dispatch),fails("TRIP_CONFLICT"));
  await assert.rejects(unassignTenantVehicle(pool,fleet.access,v,assignment.assignment_id),e=>e.code==="ASSIGNMENT_CONFLICT");
  const {acknowledgeTenantTrip,reportTenantTripReturn,completeTenantTrip}=require("../src/modules/trips/tenant-trip.service.js");
  const {submitTripExpense,reviewTripExpense,decideTripExpense,listTripExpenses}=require("../src/modules/trips/trip-expense.service.js");
  const advance={funding_mode:"advance",category:"Lunch",expense_date:now,requested_amount:"5000.00",justification:"Synthetic meal allowance",client_request_id:require("node:crypto").randomUUID()};
  await assert.rejects(submitTripExpense(pool,other.access,trip.trip_id,advance),fails("NOT_FOUND"));
  const expense=await submitTripExpense(pool,driver.access,trip.trip_id,advance);
  await assert.rejects(submitTripExpense(pool,driver.access,trip.trip_id,advance),fails("EXPENSE_CONFLICT"));
  assert.deepEqual(await listTripExpenses(pool,finance.access,trip.trip_id),{expenses:[],nextCursor:null});
  await assert.rejects(decideTripExpense(pool,finance.access,trip.trip_id,expense.expense_id,{decision:"approve",approved_amount:"5000",decision_note:"Review"}),fails("EXPENSE_CONFLICT"));
  await reviewTripExpense(pool,fleet.access,trip.trip_id,expense.expense_id,{decision:"endorse",review_note:"Work-related"});
  const paidRequest=await decideTripExpense(pool,finance.access,trip.trip_id,expense.expense_id,{decision:"approve",approved_amount:"5000",decision_note:"Authorized, not paid"});
  assert.equal(paidRequest.status,"approved");assert.equal(paidRequest.approved_amount,"5000.00");
  const {recordTripExpensePayment,settleTripAdvance,getTripExpenseBalance}=require("../src/modules/trips/trip-expense.service.js");
  assert.equal((await getTripExpenseBalance(pool,driver.access,trip.trip_id)).paid,"0.00");
  const payment={payment_confirmed:true,amount:"5000.00",payment_reference:"SYNTHETIC-PAY-1"};
  await assert.rejects(recordTripExpensePayment(pool,finance.access,trip.trip_id,expense.expense_id,{...payment,amount:"5000.01"}),fails("EXPENSE_CONFLICT"));
  await assert.rejects(recordTripExpensePayment(pool,driver.access,trip.trip_id,expense.expense_id,payment),TenantAccessDenied);
  const paymentRace=await Promise.allSettled([recordTripExpensePayment(pool,finance.access,trip.trip_id,expense.expense_id,payment),recordTripExpensePayment(pool,finance.access,trip.trip_id,expense.expense_id,payment)]);
  assert.equal(paymentRace.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(paymentRace.filter(r=>r.status==="rejected"&&r.reason.code==="EXPENSE_CONFLICT").length,1);
  assert.equal((await getTripExpenseBalance(pool,driver.access,trip.trip_id)).outstanding_advance,"5000.00");
  await assert.rejects(acknowledgeTenantTrip(pool,other.access,trip.trip_id),fails("NOT_FOUND"));
  assert.equal((await acknowledgeTenantTrip(pool,driver.access,trip.trip_id)).status,"in progress");
  await assert.rejects(unassignTenantVehicle(pool,fleet.access,v,assignment.assignment_id),e=>e.code==="ASSIGNMENT_CONFLICT");
  const reimbursement=await submitTripExpense(pool,driver.access,trip.trip_id,{...advance,funding_mode:"reimbursement",category:"Dinner",requested_amount:"120000.00",evidence_reference:"Synthetic receipt",client_request_id:require("node:crypto").randomUUID()});
  await reviewTripExpense(pool,fleet.access,trip.trip_id,reimbursement.expense_id,{decision:"endorse",review_note:"Review"});
  await assert.rejects(decideTripExpense(pool,finance.access,trip.trip_id,reimbursement.expense_id,{decision:"approve",approved_amount:"120000.00",decision_note:"Over budget"}),fails("EXPENSE_CONFLICT"));
  await decideTripExpense(pool,finance.access,trip.trip_id,reimbursement.expense_id,{decision:"approve",approved_amount:"6000.00",decision_note:"Partial approval"});
  const reimbursePayment={payment_confirmed:true,amount:"6000.00",payment_reference:"SYNTHETIC-PAY-2"};
  await assert.rejects(recordTripExpensePayment(pool,finance.access,trip.trip_id,reimbursement.expense_id,reimbursePayment),fails("EXPENSE_CONFLICT"));
  const settlement={accounted_amount:"4000.00",returned_amount:"1000.00",evidence_reference:"Synthetic advance receipt",return_reference:"SYNTHETIC-RETURN",return_confirmed:true,settlement_note:"Synthetic evidence and return checked"};
  await assert.rejects(settleTripAdvance(pool,finance.access,trip.trip_id,expense.expense_id,{...settlement,returned_amount:"999.99"}),fails("EXPENSE_CONFLICT"));
  await settleTripAdvance(pool,finance.access,trip.trip_id,expense.expense_id,settlement);
  await assert.rejects(settleTripAdvance(pool,finance.access,trip.trip_id,expense.expense_id,settlement),fails("EXPENSE_CONFLICT"));
  await recordTripExpensePayment(pool,finance.access,trip.trip_id,reimbursement.expense_id,reimbursePayment);
  const duplicate=await submitTripExpense(pool,driver.access,trip.trip_id,{...advance,funding_mode:"reimbursement",category:"Lunch",requested_amount:"1000.00",evidence_reference:" SYNTHETIC ADVANCE RECEIPT ",client_request_id:require("node:crypto").randomUUID()});
  await reviewTripExpense(pool,fleet.access,trip.trip_id,duplicate.expense_id,{decision:"endorse",review_note:"Review"});
  await decideTripExpense(pool,finance.access,trip.trip_id,duplicate.expense_id,{decision:"approve",approved_amount:"1000",decision_note:"Review"});
  await assert.rejects(recordTripExpensePayment(pool,finance.access,trip.trip_id,duplicate.expense_id,{...reimbursePayment,amount:"1000",payment_reference:"SYNTHETIC-PAY-3"}),fails("EXPENSE_CONFLICT"));
  const balance=await getTripExpenseBalance(pool,driver.access,trip.trip_id);
  assert.deepEqual(balance,{approved:"12000.00",paid:"11000.00",returned:"1000.00",accounted:"10000.00",outstanding_advance:"0.00",approved_unpaid:"1000.00"});
  await assert.rejects(getTripExpenseBalance(pool,other.access,trip.trip_id),fails("NOT_FOUND"));
  assert.equal((await reportTenantTripReturn(pool,driver.access,trip.trip_id,{final_odometer:10,return_note:"Returned"})).status,"return reported");
  assert.equal((await completeTenantTrip(pool,fleet.access,trip.trip_id,{completion_note:"Return verified"})).status,"completed");
  assert.equal((await pool.query("SELECT current_odometer FROM public.vehicles WHERE vehicle_id=$1",[v])).rows[0].current_odometer,10);
  await unassignTenantVehicle(pool,fleet.access,v,assignment.assignment_id);
  await assert.rejects(createTenantTrip(pool,fleet.access,{...plan,departure_date:"2027-01-08",return_date:"2027-01-08"}),fails("TRIP_CONFLICT"));
 }finally{
  try{if(orgs.length){await pool.query("DELETE FROM public.trip_expense_evidence_claims WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_advance_settlements WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_expense_payments WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_expense_requests WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_execution WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_dispatches WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trip_authorizations WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.trips WHERE organization_id=ANY($1::bigint[])",[orgs]);}if(vehicles.length){await pool.query("DELETE FROM public.vehicle_assignment_history WHERE vehicle_id=ANY($1::int[])",[vehicles]);await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);}if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("document registers separate vehicle and driver ownership and review",async()=>{
 const database="fleet_master_assignment_test",pool=new Pool({...databaseConfig,database,max:3});
 const {createOrganizationSession}=require("../src/modules/auth/organization-session.js");
 const {registerTenantDocument,listTenantDocuments,reviewTenantDocument}=require("../src/modules/documents/tenant-document.service.js");
 const {TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
 const tag=require("node:crypto").randomUUID(),orgs=[],users=[],vehicles=[];
 const fails=code=>e=>e.code===code;
 try{
  assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,database);
  async function org(suffix){const id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Documents test',$1,'active') RETURNING organization_id",[tag+"-"+suffix])).rows[0].organization_id;orgs.push(id);return id;}
  async function member(o,suffix,role){
   const user=(await pool.query("INSERT INTO public.users(email,password,role,status) VALUES ($1,'synthetic-only','admin','approved') RETURNING id",[tag+"-"+suffix+"@example.invalid"])).rows[0].id;users.push(user);
   const membership=(await pool.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,$4,'approved') RETURNING membership_id",[o,user,suffix,role])).rows[0].membership_id;
   const session=await createOrganizationSession(pool,{verifiedUserId:user,organizationId:o});return {membership,access:{identity:{userId:user,sid:session.sid},organizationId:o}};
  }
  async function vehicle(o,suffix){const id=(await pool.query("INSERT INTO public.vehicles(organization_id,plate_number,make,model,year) VALUES ($1,$2,'Test','Test',2022) RETURNING vehicle_id",[o,"D"+tag.slice(0,10)+suffix])).rows[0].vehicle_id;vehicles.push(id);return id;}
  const a=await org("a"),b=await org("b"),fleet=await member(a,"fleet","Fleet Manager"),reviewer=await member(a,"reviewer","Fleet Manager"),driver=await member(a,"driver","Driver"),other=await member(a,"other","Driver"),foreign=await member(b,"foreign","Fleet Manager"),finance=await member(a,"finance","Finance Manager");
  const v=await vehicle(a,"A"),outside=await vehicle(b,"B");
  const licence={document_type:"Driving licence",document_reference:"Synthetic private licence",issued_date:"2000-01-01",expiry_date:"2001-01-01"};
  const insurance={document_type:"Motor insurance",document_reference:"Synthetic vehicle policy",expiry_date:"2099-01-01"};
  await assert.rejects(registerTenantDocument(pool,driver.access,"driver",other.membership,licence),fails("NOT_FOUND"));
  await assert.rejects(registerTenantDocument(pool,fleet.access,"vehicle",outside,insurance),fails("NOT_FOUND"));
  const d=await registerTenantDocument(pool,driver.access,"driver",driver.membership,{...licence,organization_id:b,status:"accepted"});
  const vd=await registerTenantDocument(pool,fleet.access,"vehicle",v,insurance);
  assert.equal(d.status,"submitted");assert.equal(d.expiry_state,"expired");
  assert.equal(vd.expiry_state,"valid date");
  const register=await listTenantDocuments(pool,fleet.access,"vehicle",v);
  assert.deepEqual(register.documents.map(x=>x.document_id),[vd.document_id]);assert.ok(!JSON.stringify(register).includes(licence.document_reference));
  assert.deepEqual((await listTenantDocuments(pool,fleet.access,"driver",driver.membership)).documents.map(x=>x.document_id),[d.document_id]);
  await assert.rejects(listTenantDocuments(pool,foreign.access,"driver",driver.membership),fails("NOT_FOUND"));
  await assert.rejects(listTenantDocuments(pool,other.access,"driver",driver.membership),fails("NOT_FOUND"));
  await assert.rejects(listTenantDocuments(pool,finance.access,"driver",driver.membership),TenantAccessDenied);
  const {quarantineDocumentFile,recordTrustedScanResult,getTenantDocumentFile,validateDocumentBytes}=require("../src/modules/documents/tenant-document.service.js");
  const file={bytes:Buffer.from("%PDF-1.7\\nSynthetic fixture only; NOT a real screened document"),content_type:"application/pdf"};
  await assert.rejects(quarantineDocumentFile(pool,other.access,"driver",driver.membership,d.document_id,file),fails("NOT_FOUND"));
  const uploaded=await quarantineDocumentFile(pool,driver.access,"driver",driver.membership,d.document_id,file);
  assert.equal(uploaded.scan_status,"pending");assert.equal(uploaded.byte_length,file.bytes.length);
  assert.equal(Object.hasOwn(uploaded,"content_bytes"),false);
  await assert.rejects(quarantineDocumentFile(pool,driver.access,"driver",driver.membership,d.document_id,file),fails("DOCUMENT_CONFLICT"));
  await assert.rejects(getTenantDocumentFile(pool,fleet.access,"driver",driver.membership,d.document_id),fails("NOT_FOUND"));
  await assert.rejects(recordTrustedScanResult(pool,{organizationId:a,documentId:d.document_id,sha256:"0".repeat(64),verdict:"clean",scannerReference:"Synthetic test"}),fails("DOCUMENT_CONFLICT"));
  // Synthetic trusted adapter simulation only; never asserts real malware clearance.
  await recordTrustedScanResult(pool,{organizationId:a,documentId:d.document_id,sha256:validateDocumentBytes(file.bytes,file.content_type),verdict:"clean",scannerReference:"Synthetic test fixture"});
  assert.deepEqual((await getTenantDocumentFile(pool,fleet.access,"driver",driver.membership,d.document_id)).bytes,file.bytes);
  assert.deepEqual((await getTenantDocumentFile(pool,driver.access,"driver",driver.membership,d.document_id)).bytes,file.bytes);
  await assert.rejects(getTenantDocumentFile(pool,foreign.access,"driver",driver.membership,d.document_id),fails("NOT_FOUND"));
  await assert.rejects(getTenantDocumentFile(pool,other.access,"driver",driver.membership,d.document_id),fails("NOT_FOUND"));
  await assert.rejects(getTenantDocumentFile(pool,fleet.access,"vehicle",v,d.document_id),fails("NOT_FOUND"));
  const vehicleFile=await quarantineDocumentFile(pool,fleet.access,"vehicle",v,vd.document_id,file);
  await recordTrustedScanResult(pool,{organizationId:a,documentId:vehicleFile.document_id,sha256:validateDocumentBytes(file.bytes,file.content_type),verdict:"blocked",scannerReference:"Synthetic blocked fixture"});
  await assert.rejects(getTenantDocumentFile(pool,fleet.access,"vehicle",v,vd.document_id),fails("NOT_FOUND"));
  const audit=await pool.query("SELECT count(*)::int AS n FROM public.fleet_document_access_events WHERE organization_id=$1 AND document_id=$2",[a,d.document_id]);assert.equal(audit.rows[0].n,2);
  const decision={decision:"accepted",review_note:"Synthetic metadata reviewed"};
  await assert.rejects(reviewTenantDocument(pool,fleet.access,"vehicle",v,vd.document_id,decision),fails("DOCUMENT_CONFLICT"));
  assert.equal((await reviewTenantDocument(pool,reviewer.access,"vehicle",v,vd.document_id,decision)).status,"accepted");
  assert.equal((await reviewTenantDocument(pool,fleet.access,"driver",driver.membership,d.document_id,decision)).status,"accepted");
  await assert.rejects(reviewTenantDocument(pool,fleet.access,"driver",driver.membership,d.document_id,decision),fails("DOCUMENT_CONFLICT"));
 }finally{
  try{if(orgs.length){await pool.query("DELETE FROM public.fleet_document_access_events WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.fleet_document_files WHERE organization_id=ANY($1::bigint[])",[orgs]);await pool.query("DELETE FROM public.fleet_documents WHERE organization_id=ANY($1::bigint[])",[orgs]);}if(vehicles.length)await pool.query("DELETE FROM public.vehicles WHERE vehicle_id=ANY($1::int[])",[vehicles]);if(users.length){await pool.query("DELETE FROM public.user_sessions WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.organization_memberships WHERE user_id=ANY($1::int[])",[users]);await pool.query("DELETE FROM public.users WHERE id=ANY($1::int[])",[users]);}if(orgs.length)await pool.query("DELETE FROM public.organizations WHERE organization_id=ANY($1::bigint[])",[orgs]);}finally{await pool.end();}
 }
});

test("opaque session migration preserves existing legacy rows on a populated baseline", async () => {
  const { randomUUID } = require("node:crypto");
  const client = await baselinePool.connect();
  try {
    assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name, BASELINE_DATABASE);
    await client.query("BEGIN");
    const user = (await client.query(
      "INSERT INTO public.users(email,password) VALUES ($1,'synthetic-only') RETURNING id",
      [randomUUID()+"@example.test"]
    )).rows[0].id;
    const id = randomUUID();
    await client.query("INSERT INTO public.user_sessions(id,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",[id,user]);
    const before = (await client.query("SELECT * FROM public.user_sessions WHERE id=$1",[id])).rows[0];
    await client.query(fs.readFileSync(path.resolve(__dirname,"../database/migrations/0021_opaque_session_storage.sql"),"utf8"));
    const {credential_kind,token_digest,session_version,...retained} = (await client.query("SELECT * FROM public.user_sessions WHERE id=$1",[id])).rows[0];
    assert.deepEqual(retained,before);
    assert.equal(credential_kind,"legacy_jwt");
    assert.equal(token_digest,null);
    assert.equal(session_version,null);
  } finally {
    try {await client.query("ROLLBACK");} finally {client.release();}
  }
});

test("opaque session schema enforces digest, version, lifetime and tenant identity", async () => {
  const { randomUUID } = require("node:crypto");
  const { generateSessionCredential,digestSessionCredential } = require("../src/modules/auth/session-credential.js");
  const database="fleet_master_assignment_test";
  const pool=new Pool({...databaseConfig,database});
  let client;
  try {
    client=await pool.connect();
    assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name,database);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM public.schema_migrations WHERE filename='0021_opaque_session_storage.sql'")).rows[0].n,1);
    await client.query("BEGIN");
    const user=async()=> (await client.query("INSERT INTO public.users(email,password,status) VALUES ($1,'synthetic-only','approved') RETURNING id",[randomUUID()+"@example.test"])).rows[0].id;
    const u=await user(), other=await user();
    const org=async()=> (await client.query("INSERT INTO public.organizations(display_name,slug,status) VALUES ('Synthetic organization',$1,'active') RETURNING organization_id",["auth-"+randomUUID()])).rows[0].organization_id;
    const a=await org(), b=await org();
    const member=async(o,id)=> (await client.query("INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status) VALUES ($1,$2,$3,'Driver','approved') RETURNING membership_id",[o,id,randomUUID()])).rows[0].membership_id;
    const ma=await member(a,u), mb=await member(b,other);
    const credential=generateSessionCredential(), digest=digestSessionCredential(credential), version=randomUUID(), id=randomUUID();
    const insert=(opts={})=>{
      const p={id:randomUUID(),user:u,org:a,member:ma,kind:"opaque_v1",digest,version:randomUUID(),hours:8,activity:0,...opts};
      return client.query(`INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,expires_at,last_activity_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,transaction_timestamp(),transaction_timestamp()+($8::int*interval '1 hour'),transaction_timestamp()+($9::int*interval '1 second')) RETURNING id`,[p.id,p.user,p.org,p.member,p.kind,p.digest,p.version,p.hours,p.activity]);
    };
    const reject=async(opts,code,constraint)=>{
      await client.query("SAVEPOINT opaque_probe");
      try {
        await assert.rejects(insert(opts),e=>e.code===code&&(!constraint||e.constraint===constraint));
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT opaque_probe");
        await client.query("RELEASE SAVEPOINT opaque_probe");
      }
    };
    await insert({id,version});
    const row=(await client.query("SELECT id,token_digest,session_version,extract(epoch FROM expires_at-created_at)::int AS seconds FROM public.user_sessions WHERE credential_kind='opaque_v1' AND token_digest=$1",[digest])).rows[0];
    assert.equal(row.id,id);
    assert.equal(row.session_version,version);
    assert.equal(row.seconds,28800);
    assert.equal(row.token_digest.equals(digest),true);
    const replay=await client.query("SELECT id FROM public.user_sessions WHERE token_digest=$1",[digestSessionCredential(digest.toString("base64url"))]);
    assert.equal(replay.rowCount,0);
    await reject({},"23505","user_sessions_token_digest_key");
    await reject({digest:Buffer.alloc(32,3),version},"23505","user_sessions_session_version_key");
    for(const opts of [{digest:null},{digest:Buffer.alloc(31)},{digest:Buffer.alloc(33)},{version:null},{kind:"unknown"},{kind:"legacy_jwt"}]){
      await reject(opts,"23514","user_sessions_credential_shape");
    }
    for(const opts of [{hours:7},{hours:9},{activity:-1},{activity:28800}]){
      await reject({...opts,digest:Buffer.alloc(32,4)},"23514","user_sessions_opaque_lifetime");
    }
    await reject({digest:Buffer.alloc(32,5),org:b,member:ma},"23503","session_membership_identity_fk");
    await reject({digest:Buffer.alloc(32,5),org:b,member:mb},"23503","session_membership_identity_fk");
    await reject({digest:Buffer.alloc(32,5),org:null},"23514","session_context_pair");
    await insert({digest:Buffer.alloc(32,6),org:null,member:null});
    await insert({kind:"legacy_jwt",digest:null,version:null,hours:1,org:null,member:null});
  } finally {
    try {if(client){try {await client.query("ROLLBACK");} finally {client.release();}}}
    finally {await pool.end();}
  }
});

// Close both database pools after all tests finish.
test.after(async () => {
  await Promise.all([baselinePool.end(), runnerPool.end()]);
});

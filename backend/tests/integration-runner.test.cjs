"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const {
  createIntegrationPlan,
  runIntegrationSuite,
} = require("../scripts/run-integration-tests.cjs");

function createEnvironment(overrides = {}) {
  return {
    db_host: "127.0.0.1",
    db_port: "5432",
    db_name: "fleet_master_dev",
    DB_NAME: "fleet_master_dev",
    ...overrides,
  };
}

function assertRunnerRejected(suite, environment, expectedError) {
  let processLaunched = false;

  assert.throws(() => runIntegrationSuite(suite, environment, () => {
    processLaunched = true;
    return { status: 0 };
  }), expectedError);

  assert.equal(processLaunched, false);
}

test("rejects alternative database connection URLs", () => {
  assertRunnerRejected("assignment", createEnvironment({
    DATABASE_URL: "postgresql://invalid.example/test",
  }), /DATABASE_URL is not permitted/);
});

test("rejects remote uppercase database hosts", () => {
  assertRunnerRejected("assignment", createEnvironment({
    DB_HOST: "invalid.example",
  }), /require a local PostgreSQL host/);
});

test("rejects remote lowercase database hosts", () => {
  assertRunnerRejected("assignment", createEnvironment({
    db_host: "invalid.example",
  }), /require a local PostgreSQL host/);
});

test("rejects conflicting local database hosts", () => {
  assertRunnerRejected("assignment", createEnvironment({
    DB_HOST: "localhost",
  }), /Conflicting database host configuration/);
});

test("rejects unknown integration suites", () => {
  assertRunnerRejected("unknown-suite", createEnvironment(),
    /Specify an integration suite/);
});

const databaseSuites = [
  ["opaque-sessions", "fleet_master_assignment_test", "RUN_OPAQUE_SESSION_INTEGRATION", "tests/opaque-session.integration.test.cjs"],
  ["administration", "fleet_master_admin_test", "RUN_ADMIN_INTEGRATION",
    "tests/admin-bootstrap.integration.test.cjs"],
  ["assignment", "fleet_master_assignment_test", "RUN_ASSIGNMENT_INTEGRATION",
    "tests/vehicle-assignment.integration.test.cjs"],
  ["maintenance", "fleet_master_assignment_test", "RUN_MAINTENANCE_INTEGRATION",
    "tests/vehicle-maintenance.integration.test.cjs"],
  ["email-identity", "fleet_master_assignment_test", "RUN_EMAIL_IDENTITY_INTEGRATION",
    "tests/user-email-identity.integration.test.cjs"],
  ["maintenance-api", "fleet_master_assignment_test", "RUN_MAINTENANCE_API_INTEGRATION",
    "tests/vehicle-maintenance.api.integration.test.cjs"],
  ["authentication-api", "fleet_master_assignment_test", "RUN_AUTHENTICATION_API_INTEGRATION",
    "tests/authentication.api.integration.test.cjs"],
];

for (const [suite, database, flag, file] of databaseSuites) {
  test(`${suite} enforces its designated test database`, () => {
    const environment = createEnvironment();
    let launchCount = 0;

    const status = runIntegrationSuite(suite, environment,
      (executable, args, options) => {
        launchCount += 1;
        assert.equal(executable, process.execPath);
        assert.deepEqual(args, ["--test", file]);
        assert.equal(options.cwd, path.resolve(__dirname, ".."));
        assert.equal(options.stdio, "inherit");
        assert.equal(options.env.DB_NAME, database);
        assert.equal(options.env.db_name, database);
        assert.equal(options.env[flag], "1");
        assert.equal(options.env.db_host, "127.0.0.1");
        return { status: 0 };
      }
    );

    assert.equal(status, 0);
    assert.equal(launchCount, 1);
    assert.equal(environment.DB_NAME, "fleet_master_dev");
    assert.equal(environment.db_name, "fleet_master_dev");
  });
}

test("preserves migration suite database selection", () => {
  const plan = createIntegrationPlan("migrations", createEnvironment());
  assert.equal(plan.database, undefined);
  assert.equal(plan.file, "tests/migration-integration.test.cjs");
  assert.equal(plan.environment.db_name, "fleet_master_dev");
  assert.equal(plan.environment.DB_NAME, "fleet_master_dev");
});

test("propagates unsuccessful test execution status", () => {
  const status = runIntegrationSuite("assignment", createEnvironment(),
    () => ({ status: 2 }));
  assert.equal(status, 2);
});

test("propagates process execution errors", () => {
  const executionError = new Error("Simulated process execution failure");
  assert.throws(() => runIntegrationSuite("assignment", createEnvironment(),
    () => ({ error: executionError })), (error) => error === executionError);
});

test("DBT-03A child receives only explicit CI routing fields, not inherited credentials or startup overrides", () => {
  const env=createEnvironment({PATH:"/synthetic/bin",CI:"true",FMR_DBT_POSTGRES_PORT:"15432",FMR_DBT_WITNESS_PORT:"15433",GITHUB_TOKEN:"synthetic-token",DBT_PARENT_CANARY:"must-not-cross",db_user:"postgres",db_password:"synthetic-bootstrap",
    PGPASSWORD:"synthetic-pg-password",PGOPTIONS:"-c fmr.organization_id=99",NODE_OPTIONS:"--require fixture",
    JWT_SECRET:"synthetic-app-secret",POSTGRES_PASSWORD:"synthetic-service-secret",TEST_TENANT_RUNTIME_PASSWORD:"synthetic-legacy-secret"});
  const plan=createIntegrationPlan("dbt-03a",env);
  assert.deepEqual(plan.environment,{PATH:"/synthetic/bin",CI:"true",db_host:"127.0.0.1",db_port:"5432",FMR_DBT_POSTGRES_PORT:"15432",FMR_DBT_WITNESS_PORT:"15433",RUN_DBT_03A_INTEGRATION:"1"});
  assertRunnerRejected("dbt-03a",{...env,DATABASE_URL:"postgresql://invalid.example/test"},/DATABASE_URL is not permitted/);
  assertRunnerRejected("dbt-03a",{...env,DB_HOST:"invalid.example"},/require a local PostgreSQL host/);
});

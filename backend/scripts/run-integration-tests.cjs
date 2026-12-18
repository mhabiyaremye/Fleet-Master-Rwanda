"use strict";

const path = require("node:path");
const { existsSync } = require("node:fs");
const { loadEnvFile } = require("node:process");
const { spawnSync } = require("node:child_process");

const backendDirectory = path.resolve(__dirname, "..");

const integrationSuites = {
  "dbt-03a": { file: "tests/dbt-03a-isolation.integration.test.cjs", environment: { RUN_DBT_03A_INTEGRATION: "1" } },
  "opaque-sessions": { file: "tests/opaque-session.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_OPAQUE_SESSION_INTEGRATION: "1" } },
  "tenant-browser": { file: "tests/tenant-browser.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_TENANT_BROWSER_INTEGRATION: "1" } },
  "operational-rls": { file: "tests/operational-rls.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_OPERATIONAL_RLS_INTEGRATION: "1" } },
  "product-03c": { file: "tests/product-03c-membership.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_PRODUCT03C_INTEGRATION: "1" } },
  "adm-04a2": { file: "tests/adm-04a2-lifecycle.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM04A2_INTEGRATION: "1" } },
  "adm-05a": { file: "tests/adm-05a-audit-history.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM05A_INTEGRATION: "1" } },
  "adm-06a": { file: "tests/adm-06a-admission.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1" } },
  "adm-06b": { file: "tests/adm-06b-opaque-https.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06B_INTEGRATION: "1" } },
  "adm-06c": { file: "tests/adm-06c-recovery.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06C_INTEGRATION: "1" } },
  "adm-06d1": { file: "tests/adm-06d1-step-up.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1" } },
  "adm-06d2b2": { file: "tests/adm-06d2b2-enrollment.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2B2_INTEGRATION: "1" } },
  "adm-06d2c2": { file: "tests/adm-06d2c2-preauth.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2C2_INTEGRATION: "1" } },
  "adm-06d2c3": { file: "tests/adm-06d2c3-assertion.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2B2_INTEGRATION: "1", RUN_ADM06D2C2_INTEGRATION: "1", RUN_ADM06D2C3_INTEGRATION: "1" } },
  "adm-06d2c4": { file: "tests/adm-06d2c4-atomic-transaction.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2C2_INTEGRATION: "1", RUN_ADM06D2C3_INTEGRATION: "1", RUN_ADM06D2C4_INTEGRATION: "1" } },
  "adm-06d2c4-browser": { file: "tests/adm-06d2c4-browser.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2B2_INTEGRATION: "1", RUN_ADM06D2C2_INTEGRATION: "1", RUN_ADM06D2C3_INTEGRATION: "1", RUN_ADM06D2C4_INTEGRATION: "1" } },
  "adm-06d2c4-contention": { file: "tests/adm-06d2c4-finalizer-contention.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_ADM06A_INTEGRATION: "1", RUN_ADM06D1_INTEGRATION: "1", RUN_ADM06D2C2_INTEGRATION: "1", RUN_ADM06D2C3_INTEGRATION: "1", RUN_ADM06D2C4_INTEGRATION: "1" } },
  "product-03b": { file: "tests/product-03b-membership.integration.test.cjs", database: "fleet_master_product03b_test", environment: { RUN_PRODUCT03B_INTEGRATION: "1" } },
  "tenant-api": { file: "tests/tenant-api.integration.test.cjs", database: "fleet_master_assignment_test", environment: { RUN_TENANT_API_INTEGRATION: "1" } },
  administration: {
    file: "tests/admin-bootstrap.integration.test.cjs",
    database: "fleet_master_admin_test",
    environment: { RUN_ADMIN_INTEGRATION: "1" },
  },
  migrations: {
    file: "tests/migration-integration.test.cjs",
    environment: {},
  },
  assignment: {
    file: "tests/vehicle-assignment.integration.test.cjs",
    database: "fleet_master_assignment_test",
    environment: { RUN_ASSIGNMENT_INTEGRATION: "1" },
  },
  maintenance: {
    file: "tests/vehicle-maintenance.integration.test.cjs",
    database: "fleet_master_assignment_test",
    environment: { RUN_MAINTENANCE_INTEGRATION: "1" },
  },
  "email-identity": {
    file: "tests/user-email-identity.integration.test.cjs",
    database: "fleet_master_assignment_test",
    environment: { RUN_EMAIL_IDENTITY_INTEGRATION: "1" },
  },
  "maintenance-api": {
    file: "tests/vehicle-maintenance.api.integration.test.cjs",
    database: "fleet_master_assignment_test",
    environment: { RUN_MAINTENANCE_API_INTEGRATION: "1" },
  },
    "authentication-api": {
    file: "tests/authentication.api.integration.test.cjs",
    database: "fleet_master_assignment_test",
    environment: {
      RUN_AUTHENTICATION_API_INTEGRATION: "1",
    },
  },
};

const localDatabaseHosts = new Set(["localhost", "127.0.0.1", "::1"]);

function validateDatabaseConfiguration(environment) {
  if (environment.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is not permitted during integration testing."
    );
  }

  const databaseHost = environment.db_host;
  const effectiveDatabaseHost = environment.DB_HOST ?? databaseHost;

  if (
    !localDatabaseHosts.has(databaseHost) ||
    !localDatabaseHosts.has(effectiveDatabaseHost)
  ) {
    throw new Error("Integration tests require a local PostgreSQL host.");
  }

  if (databaseHost !== effectiveDatabaseHost) {
    throw new Error("Conflicting database host configuration.");
  }
}

function createIntegrationPlan(suiteName, environment) {
  if (!Object.hasOwn(integrationSuites, suiteName)) {
    throw new Error(
      `Specify an integration suite: ${Object.keys(integrationSuites).join(", ")}`
    );
  }

  validateDatabaseConfiguration(environment);

  const suite = integrationSuites[suiteName];
  // DBT fixture credentials are fixed in its test file. Do not forward
  // application secrets, bootstrap passwords, PG* or Node startup overrides.
  const testEnvironment = suiteName === "dbt-03a"
    ? { PATH: environment.PATH, CI: environment.CI, db_host: environment.db_host,
        db_port: environment.db_port, FMR_DBT_POSTGRES_PORT: environment.FMR_DBT_POSTGRES_PORT,
        ...(environment.FMR_DBT_WITNESS_PORT===undefined?{}:{FMR_DBT_WITNESS_PORT:environment.FMR_DBT_WITNESS_PORT}),
        ...suite.environment }
    : { ...environment, ...suite.environment };

  if (suite.database) {
    testEnvironment.DB_NAME = suite.database;
    testEnvironment.db_name = suite.database;
  }

  return {
    suiteName,
    file: suite.file,
    database: suite.database,
    environment: testEnvironment,
  };
}

function runIntegrationSuite(suiteName, environment, launchProcess = spawnSync) {
  const plan = createIntegrationPlan(suiteName, environment);

  console.log(`Running integration suite: ${plan.suiteName}`);
  if (plan.database) {
    console.log(`Target test database: ${plan.database}`);
  }

  const result = launchProcess(process.execPath, ["--test", plan.file], {
    cwd: backendDirectory,
    stdio: "inherit",
    env: plan.environment,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    console.error(`Integration suite failed: ${suiteName}`);
    return result.status ?? 1;
  }

  return 0;
}

if (require.main === module) {
  try {
    if (process.argv[2] === "dbt-03a") {
      if (existsSync(path.resolve(backendDirectory, "../.env")) ||
          existsSync(path.resolve(backendDirectory, ".env"))) {
        throw new Error("DBT runtime must run before owner environment file exists.");
      }
    } else {
      loadEnvFile(path.resolve(backendDirectory, "../.env"));
    }
    process.exitCode = runIntegrationSuite(process.argv[2], process.env);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { createIntegrationPlan, runIntegrationSuite, integrationSuites };

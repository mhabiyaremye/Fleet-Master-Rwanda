"use strict";

const { Pool } = require("pg");
const {
  admissionIntegrationAllowed
} = require("../../src/modules/auth/shared-auth-admission.mts");

const {
  createPrivilegedSessionService
} = require("../../src/modules/auth/privileged-session-service.cjs");

const {
  createAdmissionIntegrationPool
} = require("../../src/modules/auth/admitted-credential-verifier.mts");

if (
  !admissionIntegrationAllowed(process.env) ||
  process.env.RUN_ADM06D2C4_INTEGRATION !== "1" ||
  process.env.TENANT_ONLY_MODE !== "true" ||
  typeof process.send !== "function"
) {
  throw Error("Disposable authentication worker only");
}

const config = {
  host: "127.0.0.1",
  port: Number(process.env.db_port),
  database: "fleet_master_assignment_test",
  ssl: false,
  connectionTimeoutMillis: 3000,
  query_timeout: 5000,
  max: 2
};

const pool = (user, password) =>
  new Pool({ ...config, user, password });
function createInterruptibleFinalizer(finalizerPool, mode) {
  return {
    connect: async () => {
      const client = await finalizerPool.connect();
      let finalArgs;

      return {
        query: async (sql, args) => {
          if (sql.startsWith("SELECT fmr_mfa.finalize_preauth")) {
            const result = await client.query(sql, args);

            if (
              result.rows.length !== 1 ||
              result.rows[0].accepted !== true
            ) {
              throw Error("Finalization was not accepted");
            }

            finalArgs = args;
            return result;
          }

          if (sql === "COMMIT") {
            if (!finalArgs) {
              throw Error("Finalization boundary not reached");
            }

            if (mode === "after") {
              const committed = await client.query(sql);

              if (committed.command !== "COMMIT") {
                throw Error("Commit not confirmed");
              }
            }

            process.send({
              type: "boundary",
              finalArgs
            });

            return new Promise(() => {});
          }

          return client.query(sql, args);
        },
        release: destroy => client.release(destroy)
      };
    }
  };
}
process.once("message", async input => {
  const pools = [];

  try {
    const {
      mode,
      origin,
      admissionKey,
      attempt,
      assertion
    } = input;

    if (
      !["before", "after"].includes(mode) ||
      typeof origin !== "string" ||
      !/^https:\/\/localhost:[1-9]\d{0,4}$/.test(origin) ||
      !Buffer.isBuffer(admissionKey) ||
      admissionKey.length !== 32
    ) {
      throw Error("Invalid disposable worker input");
    }

    const issuer = pool(
      "fleet_master_preauth_issuer_ci",
      "ci_only_preauth_issuer"
    );

    const claim = pool(
      "fleet_master_preauth_claim_ci",
      "ci_only_preauth_claim"
    );

    const finalizer = pool(
      "fleet_master_preauth_final_ci",
      "ci_only_preauth_final"
    );

    const recon = pool(
      "fleet_master_preauth_recon_ci",
      "ci_only_preauth_recon"
    );

    const admission = createAdmissionIntegrationPool();

    pools.push(issuer, claim, finalizer, recon, admission);

    const service = await createPrivilegedSessionService({
      origin,
      issuerPool: issuer,
      claimPool: claim,
      admissionPool: admission,
      admissionKey,
      finalizerPool: createInterruptibleFinalizer(
        finalizer,
        mode
      ),
      reconciliationPool: recon
    });

    const outcome = await service.finish(
      attempt,
      assertion,
      { socket: { remoteAddress: "127.0.0.1" } }
    );

    process.send({
      type: "unexpected",
      status: outcome.status
    });
  } catch {
    process.send({ type: "error" });
  } finally {
    await Promise.allSettled(
      pools.map(connection => connection.end())
    );

    process.exitCode = 1;

    if (process.connected) {
      process.disconnect();
    }
  }
});

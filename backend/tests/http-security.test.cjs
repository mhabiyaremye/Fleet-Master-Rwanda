"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
  configureHttpSecurity,
} = require("../src/config/http-security.js");

async function withServer(callback) {
  const app = express();

  configureHttpSecurity(app);

  app.get("/probe", (req, res) => {
    res.json({ status: "ok" });
  });

  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, "127.0.0.1", () => {
      resolve(instance);
    });

    instance.once("error", reject);
  });

  try {
    await callback(
      `http://127.0.0.1:${server.address().port}`
    );
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

test("HTTP responses contain security headers", async () => {
  await withServer(async url => {
    const response = await fetch(`${url}/probe`);

    assert.equal(response.status, 200);

    assert.equal(
      response.headers.get("x-powered-by"),
      null
    );

    assert.equal(
      response.headers.get("x-content-type-options"),
      "nosniff"
    );

    assert.equal(
      response.headers.get("x-frame-options"),
      "DENY"
    );

    assert.equal(
      response.headers.get("referrer-policy"),
      "no-referrer"
    );
  });
});

test("requests without Origin receive no CORS approval",
  async () => {
    await withServer(async url => {
      const response = await fetch(`${url}/probe`);

      assert.equal(response.status, 200);

      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null
      );
    });
  }
);

test("unapproved origins receive no CORS approval",
  async () => {
    await withServer(async url => {
      const response = await fetch(`${url}/probe`, {
        headers: {
          Origin: "https://untrusted.example",
        },
      });

      assert.equal(response.status, 200);

      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null
      );
    });
  }
);

test("approved development origin receives CORS approval",
  async () => {
    await withServer(async url => {
      const origin = "http://localhost:5173";

      const response = await fetch(`${url}/probe`, {
        headers: { Origin: origin },
      });

      assert.equal(
        response.headers.get("access-control-allow-origin"),
        origin
      );
    });
  }
);

test("approved origin supports authorization preflight",
  async () => {
    await withServer(async url => {
      const response = await fetch(`${url}/probe`, {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:5173",
          "Access-Control-Request-Method": "PATCH",
          "Access-Control-Request-Headers":
            "authorization,content-type",
        },
      });

      assert.equal(response.status, 204);

      assert.equal(
        response.headers.get("access-control-allow-origin"),
        "http://localhost:5173"
      );

      assert.match(
        response.headers.get("access-control-allow-headers"),
        /authorization/i
      );

      assert.match(
        response.headers.get("access-control-allow-methods"),
        /PATCH/
      );
    });
  }
);

test("PRODUCT03D integration executor fails closed outside explicitly isolated CI",()=>{
 const {integrationAllowed,createMembershipIntegrationExecutor}=require("../src/config/membership-integration-executor.js");
 const env={CI:"true",RUN_TENANT_BROWSER_INTEGRATION:"1",PRODUCT03D_INTEGRATION:"true",TENANT_ONLY_MODE:"true",NODE_ENV:"test",
 db_host:"127.0.0.1",db_name:"fleet_master_assignment_test",DB_NAME:"fleet_master_assignment_test",DB_USER:"fleet_master_runtime",
 db_user:"fleet_master_ci",db_password:"ci_only_app_password",TEST_MEMBERSHIP_EXECUTOR_PASSWORD:"ci_only_membership_executor",db_port:"15432"};
 assert.equal(integrationAllowed(env),true);
 for(const override of [{CI:"false"},{RUN_TENANT_BROWSER_INTEGRATION:undefined},{PRODUCT03D_INTEGRATION:"false"},{TENANT_ONLY_MODE:"false"},{NODE_ENV:"production"},{DATABASE_URL:"postgres://fixture.invalid/db"},{db_host:"fixture.invalid"},{DB_HOST:"fixture.invalid"},{DB_NAME:"production"},{db_name:"staging"},{DB_USER:"postgres"},{TEST_MEMBERSHIP_EXECUTOR_PASSWORD:"wrong"},{DB_PORT:"5432"},{DB_SSL_MODE:"verify-full"}]){
  const rejected={...env,...override};assert.equal(integrationAllowed(rejected),false);assert.throws(()=>createMembershipIntegrationExecutor(rejected),/isolated CI/);
 }
});


"use strict";

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");

require("../src/config/environment.js");

const TEST_DATABASE = "fleet_master_assignment_test";

if (process.env.RUN_EMAIL_IDENTITY_INTEGRATION !== "1") {
  throw new Error("Use the email identity integration test command");
}

if (
  process.env.DATABASE_URL ||
  process.env.db_host !== "127.0.0.1" ||
  (process.env.DB_HOST ?? process.env.db_host) !== "127.0.0.1"
) {
  throw new Error("Email identity tests require local PostgreSQL");
}

const pool = new Pool({
  host: process.env.db_host,
  port: Number(process.env.db_port || 5432),
  user: process.env.db_user,
  password: process.env.db_password,
  database: TEST_DATABASE,
  ssl: false,
  connectionTimeoutMillis: 5000,
});

async function withTestTransaction(operation) {
  const client = await pool.connect();

  try {
    const identity = await client.query(
      "SELECT current_database() AS name"
    );

    assert.equal(identity.rows[0].name, TEST_DATABASE);

    await client.query("BEGIN");

    try {
      await operation(client);
    } finally {
      await client.query("ROLLBACK");
    }
  } finally {
    client.release();
  }
}

function createEmail() {
  return `identity-${randomUUID()}@example.test`;
}

async function insertUser(client, email) {
  const result = await client.query(
    `INSERT INTO public.users (
      email,
      password,
      employee_id,
      firstname,
      lastname,
      role,
      status
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING id, email`,
    [
      email,
      "synthetic-test-password-placeholder",
      randomUUID(),
      "Test",
      "Identity",
      "Driver",
      "pending",
    ]
  );

  return result.rows[0];
}

function isNormalizedEmailViolation(error) {
  assert.equal(error.code, "23505");
  assert.equal(error.constraint, "users_normalized_email_key");
  return true;
}

test("accepts distinct email identities", async () => {
  await withTestTransaction(async (client) => {
    const first = await insertUser(client, createEmail());
    const second = await insertUser(client, createEmail());

    assert.notEqual(first.id, second.id);
    assert.notEqual(first.email, second.email);
  });
});

test("rejects identical email addresses", async () => {
  await withTestTransaction(async (client) => {
    const email = createEmail();

    await insertUser(client, email);

    await assert.rejects(
      () => insertUser(client, email),
      (error) => {
        assert.equal(error.code, "23505");

        assert.ok([
          "users_email_key",
          "users_normalized_email_key",
        ].includes(error.constraint));

        return true;
      }
    );
  });
});

test("rejects duplicate email capitalization", async () => {
  await withTestTransaction(async (client) => {
    const email = createEmail();

    await insertUser(client, email);

    await assert.rejects(
      () => insertUser(client, email.toUpperCase()),
      isNormalizedEmailViolation
    );
  });
});

test("rejects duplicate email with surrounding spaces", async () => {
  await withTestTransaction(async (client) => {
    const email = createEmail();

    await insertUser(client, email);

    await assert.rejects(
      () => insertUser(client, `  ${email}  `),
      isNormalizedEmailViolation
    );
  });
});

test("rejects duplicate email during account update", async () => {
  await withTestTransaction(async (client) => {
    const first = await insertUser(client, createEmail());
    const second = await insertUser(client, createEmail());

    await assert.rejects(
      () => client.query(
        `UPDATE public.users
         SET email = $1
         WHERE id = $2`,
        [first.email.toUpperCase(), second.id]
      ),
      isNormalizedEmailViolation
    );
  });
});

test("preserves the original stored email representation", async () => {
  await withTestTransaction(async (client) => {
    const email = createEmail().toUpperCase();

    const user = await insertUser(client, email);

    assert.equal(user.email, email);
  });
});

after(async () => {
  await pool.end();
});

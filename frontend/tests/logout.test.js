import assert from "node:assert/strict";
import { test } from "node:test";
import { endSession } from "../src/services/session.js";

function fixture() {
  const values = new Map([["token", "test-token"], ["role", "admin"], ["unrelated", "keep"]]);
  return { values, storage: { getItem: key => values.get(key), removeItem: key => values.delete(key) } };
}
test("logout sends current token and clears local keys after confirmed revocation", async () => {
  const { storage, values } = fixture();
  const result = await endSession({ storage, request: async (path, options) => {
    assert.equal(path, "/logout");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return { status: 204 };
  } });
  assert.equal(result.confirmed, true);
  assert.deepEqual([...values], [["unrelated", "keep"]]);
});
test("network errors and unconfirmed responses still clear local credentials", async () => {
  for (const request of [async () => { throw new Error("Offline"); }, async () => ({ status: 500 }), async () => ({ status: 401 }), async () => ({ status: 200 })]) {
    const { storage, values } = fixture();
    assert.equal((await endSession({ storage, request })).confirmed, false);
    assert.deepEqual([...values], [["unrelated", "keep"]]);
  }
});
test("missing local token requires no request and clears stale role", async () => {
  const { storage, values } = fixture();
  values.delete("token");
  assert.equal((await endSession({ storage, request: async () => assert.fail("Unexpected request") })).confirmed, true);
  assert.deepEqual([...values], [["unrelated", "keep"]]);
});

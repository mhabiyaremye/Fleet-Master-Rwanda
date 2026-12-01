import assert from "node:assert/strict";
import { test } from "node:test";
import { expireRejectedSession } from "../src/services/session.js";
function fixture() {
  const data = new Map([["token", "current-token"], ["role", "admin"], ["unrelated", "keep"]]);
  return { data, storage: { getItem: key => data.get(key), removeItem: key => data.delete(key) } };
}
test("current authenticated 401 removes only application credentials", () => {
  const { data, storage } = fixture();
  assert.equal(expireRejectedSession({ status: 401, authorization: "Bearer current-token", path: "/vehicles", storage }), true);
  assert.deepEqual([...data], [["unrelated", "keep"]]);
});
test("late unauthorized response cannot invalidate a newer login", () => {
  const { data, storage } = fixture();
  assert.equal(expireRejectedSession({ status: 401, authorization: "Bearer old-token", path: "/vehicles", storage }), false);
  assert.equal(data.get("token"), "current-token");
});
test("public failures, explicit logout, forbidden and network responses do not expire the session", () => {
  for (const [status, authorization, path] of [
    [401, null, "/login"], [401, "Bearer current-token", "/logout"],
    [403, "Bearer current-token", "/vehicles"], [500, "Bearer current-token", "/vehicles"],
    [401, "Bearer ", "/vehicles"],
  ]) {
    const { data, storage } = fixture();
    assert.equal(expireRejectedSession({ status, authorization, path, storage }), false);
    assert.equal(data.get("token"), "current-token");
  }
});

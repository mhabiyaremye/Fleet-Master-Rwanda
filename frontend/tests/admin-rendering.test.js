import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
let vite, AccountOverview, AccountList, AccountConfirmation;
before(async () => {
  vite = await createServer({ configFile: false, plugins: [react()], appType: "custom", logLevel: "error", server: { middlewareMode: true, watch: null, ws: false } });
  ({ AccountOverview, AccountList, AccountConfirmation } = await vite.ssrLoadModule("/src/features/administration/AccountViews.jsx"));
}, { timeout: 30000 });
after(async () => { await vite?.close(); });
const user = { employee_id: "EMP-001", firstname: "Test", lastname: "Employee", email: "test@example.invalid", status: "pending" };
test("unavailable account metrics do not render false zero counts", () => {
  const html = renderToStaticMarkup(createElement(AccountOverview, { accounts: null }));
  assert.equal((html.match(/Not available/g) || []).length, 6);
  const empty = renderToStaticMarkup(createElement(AccountOverview, { accounts: { pending: [], approved: [], deactivated: [] } }));
  assert.equal((empty.match(/>0<\/dd>/g) || []).length, 6);
});
test("pending account controls expose identity and action names", () => {
  const html = renderToStaticMarkup(createElement(AccountList, { status: "pending", users: [user], query: "", role: "all" }));
  assert.ok(html.includes("EMP-001"));
  assert.ok(html.includes(">Approve</span>"));
  assert.ok(html.includes(">Reject</span>"));
  assert.ok(!html.includes(">Deactivate</span>"));
});
test("approval confirmation limits role choices and requires selection", () => {
  const html = renderToStaticMarkup(createElement(AccountConfirmation, { confirmation: { action: "approve", user }, role: "", busy: false }));
  assert.ok(html.includes("Fleet Manager"));
  assert.ok(!html.includes('value="admin"'));
  assert.match(html, /type="submit"[^>]*disabled=""/);
});

test("account cards separate employee identity from status and preserve full details", () => {
  const html = renderToStaticMarkup(createElement(AccountList, { status: "approved", users: [{...user, role:"Fleet Manager", status:"approved", gender:"Female"}], query:"", role:"all" }));
  assert.match(html, /class="fmr-admin__avatar" aria-hidden="true">TE</);
  assert.match(html, /<h3>Test Employee<\/h3><p>Fleet Manager<\/p>/);
  assert.match(html, /class="fmr-admin__account-status"/);
  assert.ok(html.includes("test@example.invalid"));
  assert.ok(html.includes("Female"));
  assert.ok(html.includes(">Deactivate</span>"));
});

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { PRODUCT_OWNERSHIP, COPYRIGHT_NOTICE } from "../src/shared/config/ownership.js";

let vite;
let App;
let CopyrightFooter;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: App } = await vite.ssrLoadModule("/src/App.jsx"));
  ({ default: CopyrightFooter } = await vite.ssrLoadModule("/src/shared/components/CopyrightFooter.jsx"));
}, { timeout: 30000 });

after(async () => { await vite?.close(); });

const expected = "© 2026 Habiyaremye Mustakim. All rights reserved.";

test("canonical product ownership retains the declared holder and year", () => {
  assert.equal(PRODUCT_OWNERSHIP.product, "Fleet Master Rwanda");
  assert.equal(PRODUCT_OWNERSHIP.copyrightHolder, "Habiyaremye Mustakim");
  assert.equal(PRODUCT_OWNERSHIP.copyrightYear, 2026);
  assert.equal(COPYRIGHT_NOTICE, expected);
  assert.ok(Object.isFrozen(PRODUCT_OWNERSHIP));
});

test("footer renders a single semantic ownership landmark without caller overrides", () => {
  const html = renderToStaticMarkup(createElement(CopyrightFooter, { copyrightHolder: "Other owner" }));
  assert.match(html, /<footer[^>]*aria-label="Product ownership"/);
  assert.ok(html.includes(expected));
  assert.ok(html.includes("Fleet Master Rwanda"));
  assert.ok(!html.includes("Other owner"));
});

for (const [path, role, heading] of [
  ["/login", null, "Welcome back"],
  ["/create-account", null, "Create your account"],
  ["/admin", "admin", "Pending Account Requests"],
  ["/fleet-manager", "Fleet Manager", "Fleet Manager Dashboard"],
]) {
  test(`application ownership footer is retained on ${path}`, () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: { getItem: (key) => key === "role" ? role : key === "token" && role ? "test-only-token" : null },
    });
    try {
      const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(App)));
      assert.ok(html.includes(heading));
      if (role) {
        assert.match(html, />Log out<\/span>/);
        assert.ok(html.includes("fmr-dashboard__header"));
        assert.ok(html.includes('href="#dashboard-main"'));
        assert.equal((html.match(/<main\b/g) || []).length, 1);
        assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
      }
      else assert.doesNotMatch(html, />Log out<\/span>/);
      assert.equal((html.match(/class="fmr-copyright-footer"/g) || []).length, 1);
      assert.ok(html.includes(expected));
      assert.ok(html.indexOf(expected) > html.indexOf(heading));
    } finally {
      if (original) Object.defineProperty(globalThis, "sessionStorage", original);
      else delete globalThis.sessionStorage;
    }
  });
}

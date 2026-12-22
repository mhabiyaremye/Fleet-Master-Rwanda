import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup, renderToPipeableStream } from "react-dom/server";
import { PassThrough } from "node:stream";
import { MemoryRouter } from "react-router-dom";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { PRODUCT_OWNERSHIP, COPYRIGHT_NOTICE } from "../src/shared/config/ownership.js";

let vite;
let App;
let CopyrightFooter;
let RouteLoading;
let RouteErrorBoundary;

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
  ({ default: RouteLoading } = await vite.ssrLoadModule("/src/shared/components/RouteLoading.jsx"));
  ({ default: RouteErrorBoundary } = await vite.ssrLoadModule("/src/shared/components/RouteErrorBoundary.jsx"));
}, { timeout: 30000 });

after(async () => { await vite?.close(); });

// Wait for real lazy route imports instead of asserting against a Suspense placeholder.
function renderResolved(element) {
  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    let html = "";
    output.setEncoding("utf8");
    output.on("data", chunk => { html += chunk; });
    output.on("end", () => resolve(html));
    output.on("error", reject);
    const stream = renderToPipeableStream(element, {
      onAllReady() { stream.pipe(output); },
      onError(error) { reject(error); },
      onShellError(error) { reject(error); },
    });
  });
}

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
  ["/admin", "admin", "Account overview"],
  ["/fleet-manager", "Fleet Manager", "Fleet Manager Dashboard"],
]) {
  test(`application ownership footer is retained on ${path}`, async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: { getItem: (key) => key === "role" ? role : key === "token" && role ? "test-only-token" : null },
    });
    try {
      const element = createElement(MemoryRouter, { initialEntries: [path] }, createElement(App));
      // Public routes are eager: deterministic static markup avoids streaming chunk ordering.
      // A streamed Suspense response may contain both fallback and resolved markup.
      // Resolve real lazy modules first, then inspect the complete static tree.
      // The browser suite independently checks one actual resolved main landmark.
      if (role) await renderResolved(element);
      const html = renderToStaticMarkup(element);
      if (role) assert.doesNotMatch(html, /aria-label="Loading workspace"/);
      assert.ok(html.includes(heading));
      if (role) {
        assert.match(html, />Log out<\/span>/);
        assert.ok(html.includes("fmr-dashboard__header"));
        assert.equal((html.match(/data-brand="fleet-master"/g) || []).length, 1);
        assert.ok(html.includes('class="fmr-dashboard__sidebar" aria-label="Workspace sections"'));
        assert.ok(html.includes('aria-label="Signed-in employee"'));
        assert.ok(html.includes('data-icon="user"'));
        assert.ok(html.includes("Loading profile…"));
        assert.ok(html.includes('href="#dashboard-main"'));
        const mainTags = html.match(/<main(?:\s[^>]*|)>/g) || [];
        assert.equal(mainTags.length, 1, "Main landmark tags: " + JSON.stringify(mainTags));
        assert.match(mainTags[0], /id="dashboard-main"/);
        assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
      }
      else {
        assert.doesNotMatch(html, />Log out<\/span>|<img\b|fleet-login|fmr-auth-hero/);
        assert.ok(html.includes("fmr-auth-brand__identity"));
        assert.doesNotMatch(html, /fmr-auth-explore|fmr-auth-features/);
        assert.ok(html.includes(path === "/create-account" ? "Employee registration" : "Employee access"));
        if (path === "/create-account") {
          assert.ok(html.includes("Employee information"));
          assert.ok(html.includes("Sign-in details"));
          assert.ok(html.includes("Request account"));
        } else {
          assert.ok(html.includes("Forgot password?"));
          assert.ok(html.includes("Self-service reset is not available yet."));
          assert.match(html, /<main(?:\s[^>]*|)>/);
          assert.equal((html.match(/<main(?:\s[^>]*|)>/g) || []).length, 1);
          assert.equal((html.match(/<form(?:\s[^>]*|)>/g) || []).length, 1);
          assert.ok(html.includes("Sign in with your employee account to access your workspace."));
        }
      }
      assert.equal((html.match(/class="fmr-copyright-footer"/g) || []).length, 1);
      assert.ok(html.includes(expected));
      assert.ok(html.indexOf(expected) > html.indexOf(heading));
      assert.ok(html.indexOf("</main>") < html.indexOf('aria-label="Product ownership"'));
    } finally {
      if (original) Object.defineProperty(globalThis, "sessionStorage", original);
      else delete globalThis.sessionStorage;
    }
  });
}

test("route loading feedback identifies a busy workspace", () => {
  const html = renderToStaticMarkup(createElement(RouteLoading));
  assert.match(html, /aria-busy="true"/);
  assert.ok(html.includes("Loading workspace"));
});
test("route recovery boundary renders healthy children without an error screen", () => {
  const html = renderToStaticMarkup(createElement(RouteErrorBoundary, null, createElement("p", null, "Healthy workspace")));
  assert.equal(html, "<p>Healthy workspace</p>");
});
test("wrong-role requests do not render the protected workspace", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: key => key === "role" ? "admin" : key === "token" ? "test-token" : null } });
  try {
    const html = await renderResolved(createElement(MemoryRouter, { initialEntries: ["/fleet-manager"] }, createElement(App)));
    assert.ok(!html.includes("Fleet Manager Dashboard"));
    assert.ok(html.includes(expected));
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  }
});

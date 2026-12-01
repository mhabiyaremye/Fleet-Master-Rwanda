import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let AuthLayout;
before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: AuthLayout } = await vite.ssrLoadModule("/src/shared/layouts/AuthLayout.jsx"));
}, { timeout: 30000 });
after(async () => { await vite?.close(); });

function render(props, child) {
  return renderToStaticMarkup(createElement(AuthLayout, props, child));
}

test("authentication layout exposes a main landmark labelled by its page heading", () => {
  const html = render({ title: "Welcome back", description: "Sign in to your workspace." }, createElement("form"));
  const heading = html.match(/<h1 id="([^"]+)">Welcome back<\/h1>/);
  assert.ok(heading);
  assert.ok(html.includes(`aria-labelledby="${heading[1]}"`));
  assert.match(html, /<main\b/);
  assert.ok(html.includes("Sign in to your workspace."));
  assert.match(html, /<form><\/form>/);
});

test("authentication layout renders branding and caller supplied footer", () => {
  const html = render({ title: "Create account", footer: createElement("a", { href: "/login" }, "Sign in") });
  assert.ok(html.includes("Fleet Master Rwanda"));
  assert.match(html, /<a href="\/login">Sign in<\/a>/);
});

test("authentication layout omits optional footer and description", () => {
  const html = render({ title: "Sign in" });
  assert.doesNotMatch(html, /fmr-auth-panel__footer/);
  assert.match(html, /<header class="fmr-auth-panel__header"><h1[^>]*>Sign in<\/h1><\/header>/);
});

test("authentication brand explains real fleet operations and includes a responsive photograph", () => {
  const html = render({ title: "Sign in to FMR" });
  assert.ok(html.includes("Manage your vehicles, driver assignments, maintenance records and fuel budgets."));
  for (const label of ["Vehicles", "Drivers", "Maintenance", "Fuel budgets"]) assert.ok(html.includes(label));
  assert.match(html, /<img class="fmr-auth-hero__photo"[^>]*aria-hidden="true"[^>]*referrerPolicy="no-referrer"/i);
  assert.ok(html.includes("3717291"));
  assert.match(html, /srcSet="[^"]*480w[^"]*960w[^"]*1440w"/i);
  assert.doesNotMatch(html, /fmr-auth-illustration|Manage your fleet with confidence/);
});
test("feature explorer preserves accessible button selection and live description", () => {
  const html = render({ title:"Sign in" });
  assert.equal((html.match(/aria-pressed="true"/g)||[]).length,1);
  assert.equal((html.match(/aria-pressed="false"/g)||[]).length,3);
  assert.ok(html.includes('aria-live="polite"'));
  assert.ok(html.includes("Register vehicles and monitor availability"));
});

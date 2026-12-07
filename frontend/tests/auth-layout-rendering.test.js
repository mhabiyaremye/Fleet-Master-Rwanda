import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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

test("both authentication modes expose only a static product identity beside the form", () => {
  for (const mode of ["login", "register"]) {
    const html = render({ title: "Account access", mode }, createElement("form", null, createElement("input", { name: "example" })));
    const brand = html.match(/<header class="fmr-auth-brand">([\s\S]*?)<\/header>/)?.[1];
    assert.ok(brand);
    assert.ok(brand.includes("Fleet Master Rwanda"));
    assert.ok(brand.includes("Fleet management system"));
    assert.equal((brand.match(/data-brand="fleet-master"/g) || []).length, 1);
    assert.match(brand, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
    assert.doesNotMatch(brand, /data-icon="route"/);
    assert.doesNotMatch(brand, /<button\b|<a\b|<input\b|<img\b|<p\b/);
    assert.doesNotMatch(html, /fmr-auth-explore|fmr-auth-features|Product preview|Live GPS tracking/);
    assert.ok(html.includes('name="example"'));
    assert.ok(html.includes(mode === "register" ? "Employee registration" : "Employee access"));
  }
});

test("superseded photo and asset folder are absent; motion is optional", () => {
  assert.equal(existsSync(new URL("../src/assets/", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/shared/layouts/FleetPhoto.jsx", import.meta.url)), false);
  const motion = readFileSync(new URL("../src/shared/styles/motion.css", import.meta.url),"utf8");
  assert.match(motion, /prefers-reduced-motion: no-preference/);
  assert.match(motion, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(motion, /fmr-photo-enter|fmr-auth-hero__photo/);
});


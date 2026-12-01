import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let StatusBadge;
let EmptyState;
before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: StatusBadge } = await vite.ssrLoadModule("/src/shared/components/StatusBadge.jsx"));
  ({ default: EmptyState } = await vite.ssrLoadModule("/src/shared/components/EmptyState.jsx"));
}, { timeout: 30000 });
after(async () => { await vite?.close(); });

function render(Component, props, ...children) {
  return renderToStaticMarkup(createElement(Component, props, ...children));
}

test("status badge exposes visible text and hides decorative dot", () => {
  const html = render(StatusBadge, { variant: "success" }, "Available");
  assert.match(html, /fmr-status-badge--success/);
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, />Available<\/span>/);
});

test("status badge supports all variants and neutral fallback", () => {
  for (const variant of ["neutral", "info", "success", "warning", "danger"]) {
    assert.ok(render(StatusBadge, { variant }, "Status").includes(`fmr-status-badge--${variant}`));
  }
  assert.match(render(StatusBadge, { variant: "invalid" }, "Unknown"), /fmr-status-badge--neutral/);
});

test("empty state renders title and description without an implicit action", () => {
  const html = render(EmptyState, { title: "No vehicles", description: "Try another search." });
  assert.ok(html.includes("No vehicles"));
  assert.ok(html.includes("Try another search."));
  assert.doesNotMatch(html, /<button|fmr-empty-state__action/);
});

test("empty state preserves caller supplied native action", () => {
  const html = render(EmptyState, { title: "No matches", action: createElement("button", { type: "button" }, "Clear filters") });
  assert.match(html, /<button type="button">Clear filters<\/button>/);
});

test("empty state hides decorative icon from assistive technology", () => {
  assert.match(render(EmptyState, { title: "No records", icon: "i" }), /class="fmr-empty-state__icon" aria-hidden="true"/);
});

test("both components escape untrusted text", () => {
  for (const html of [render(StatusBadge, {}, "<script>bad</script>"), render(EmptyState, { title: "<script>bad</script>" })]) {
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("<script>"));
  }
});

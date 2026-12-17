import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let Alert;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: Alert } = await vite.ssrLoadModule("/src/shared/components/Alert.jsx"));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

function render(props = {}, message = "Vehicle saved.") {
  return renderToStaticMarkup(createElement(Alert, props, message));
}

test("information feedback uses a polite status region by default", () => {
  const html = render();
  assert.match(html, /role="status"/);
  assert.match(html, /aria-atomic="true"/);
  assert.match(html, /fmr-alert--info/);
  assert.match(html, />Information<\/div>/);
});

test("all variants provide visible severity labels and appropriate roles", () => {
  for (const [variant, title, role] of [
    ["info", "Information", "status"],
    ["success", "Success", "status"],
    ["warning", "Attention", "status"],
    ["error", "Error", "alert"],
  ]) {
    const html = render({ variant });
    assert.ok(html.includes(`fmr-alert--${variant}`));
    assert.ok(html.includes(`>${title}</div>`));
    assert.ok(html.includes(`role="${role}"`));
    assert.match(html, /class="fmr-alert__marker" aria-hidden="true"/);
  }
});

test("custom titles and native identifiers are preserved", () => {
  const html = render({ variant: "success", title: "Vehicle registered", id: "save-feedback", className: "form-feedback" });
  assert.match(html, /id="save-feedback"/);
  assert.match(html, /class="fmr-alert-region form-feedback"/);
  assert.ok(html.includes("Vehicle registered"));
  assert.ok(html.includes("Vehicle saved."));
});

test("unknown variants fall back safely to information", () => {
  const html = render({ variant: "unknown" });
  assert.match(html, /fmr-alert--info/);
  assert.match(html, /role="status"/);
});

test("empty feedback preserves the live region without a decorative panel", () => {
  for (const empty of ["", null, false]) {
    const html = render({ variant: "error" }, empty);
    assert.match(html, /role="alert"/);
    assert.match(html, /aria-atomic="true"/);
    assert.doesNotMatch(html, /fmr-alert--error|fmr-alert__title/);
  }
});

test("arbitrary message and title text are escaped by React", () => {
  const html = render({ title: "<script>bad</script>" }, "<img src=x onerror=alert(1)>");
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&lt;img"));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
});

test("only dismissible messages expose an explicitly named dismissal button", () => {
  assert.match(render({ variant: "success", onDismiss: () => {} }), /type="button"[^>]*aria-label="Dismiss message"/);
  assert.doesNotMatch(render({ variant: "error" }), /Dismiss message/);
  assert.doesNotMatch(render({ onDismiss: () => {} }, ""), /Dismiss message/);
});

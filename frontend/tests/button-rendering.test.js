import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let Button;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: Button } = await vite.ssrLoadModule("/src/shared/components/Button.jsx"));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

function render(props = {}, label = "Save changes") {
  return renderToStaticMarkup(createElement(Button, props, label));
}

test("button defaults to a non-submitting native button", () => {
  const html = render();
  assert.match(html, /^<button\b/);
  assert.match(html, /type="button"/);
  assert.match(html, /fmr-button--primary fmr-button--md/);
  assert.ok(html.includes("Save changes"));
  assert.doesNotMatch(html, / disabled(?:=|\s|>)/);
});

test("button preserves valid explicit form types and falls back for invalid types", () => {
  for (const type of ["submit", "reset"]) {
    assert.ok(render({ type }).includes(`type="${type}"`));
  }
  assert.match(render({ type: "invalid" }), /type="button"/);
});

test("button supports all variants and sizes, with safe defaults", () => {
  for (const variant of ["primary", "secondary", "success", "danger", "outline", "ghost"]) {
    assert.ok(render({ variant }).includes(`fmr-button--${variant}`));
  }
  for (const size of ["sm", "md", "lg"]) {
    assert.ok(render({ size }).includes(`fmr-button--${size}`));
  }
  assert.match(render({ variant: "invalid", size: "invalid" }), /fmr-button--primary fmr-button--md/);
});

test("loading disables the native button and exposes busy state and label", () => {
  const html = render({ loading: true, loadingLabel: "Saving…" });
  assert.match(html, / disabled=""/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /class="fmr-button__spinner" aria-hidden="true"/);
  assert.ok(html.includes("Saving…"));
  assert.ok(!html.includes("Save changes"));
});

test("loading without a replacement label preserves the action name", () => {
  assert.ok(render({ loading: true }).includes("Save changes"));
});

test("explicit disabled state and native accessibility attributes are preserved", () => {
  const html = render({ disabled: true, id: "save", "aria-describedby": "help", className: "custom" });
  assert.match(html, / disabled=""/);
  assert.match(html, /id="save"/);
  assert.match(html, /aria-describedby="help"/);
  assert.match(html, /fmr-button--md custom/);
  assert.doesNotMatch(html, /aria-busy=/);
});

test("React escapes arbitrary button text", () => {
  const html = render({}, "<script>alert(1)</script>");
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
});

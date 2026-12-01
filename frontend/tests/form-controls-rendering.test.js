import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let Input;
let Select;
let Textarea;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: Input } = await vite.ssrLoadModule("/src/shared/components/Input.jsx"));
  ({ default: Select } = await vite.ssrLoadModule("/src/shared/components/Select.jsx"));
  ({ default: Textarea } = await vite.ssrLoadModule("/src/shared/components/Textarea.jsx"));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

function render(Component, props, ...children) {
  return renderToStaticMarkup(createElement(Component, props, ...children));
}

test("input associates a visible label with the explicit control ID", () => {
  const html = render(Input, { id: "email", label: "Email address", type: "email", name: "email", autoComplete: "email", required: true });
  assert.match(html, /<label[^>]*for="email"/);
  assert.match(html, /<input[^>]*id="email"/);
  assert.match(html, /type="email"/);
  assert.match(html, /name="email"/);
  assert.match(html, /autoComplete="email"/i);
  assert.match(html, /required=""/);
  assert.match(html, /aria-hidden="true"> \*/);
});

test("generated IDs are unique and match their labels", () => {
  const html = renderToStaticMarkup(createElement(Fragment, null,
    createElement(Input, { label: "First name" }),
    createElement(Input, { label: "Last name" }),
  ));
  const ids = [...html.matchAll(/<input[^>]*\bid="([^"]+)"/g)].map(match => match[1]);
  const labels = [...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(ids, labels);
});

test("hint and error descriptions are linked and external descriptions preserved", () => {
  const html = render(Input, { id: "plate", label: "Plate", hint: "Use the registration plate.", error: "Plate is required.", "aria-describedby": "external plate-hint external" });
  assert.match(html, /aria-describedby="external plate-hint plate-error"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /id="plate-hint">Use the registration plate\./);
  assert.match(html, /id="plate-error">Plate is required\./);
});

test("valid input has no spurious error or description attributes", () => {
  const html = render(Input, { label: "Name" });
  assert.doesNotMatch(html, /aria-invalid=|aria-describedby=|fmr-field__error/);
  assert.match(html, /type="text"/);
});

test("native numeric constraints and disabled state are forwarded", () => {
  const html = render(Input, { label: "Odometer", type: "number", min: 0, step: 1, disabled: true, defaultValue: 100 });
  assert.match(html, /type="number"/);
  assert.match(html, /min="0"/);
  assert.match(html, /step="1"/);
  assert.match(html, /disabled=""/);
  assert.match(html, /value="100"/);
});

test("select preserves native options, selected value and required state", () => {
  const html = render(Select, { id: "energy", label: "Energy type", defaultValue: "diesel", required: true },
    createElement("option", { value: "petrol" }, "Petrol"),
    createElement("option", { value: "diesel" }, "Diesel"),
  );
  assert.match(html, /<select[^>]*id="energy"/);
  assert.match(html, /required=""/);
  assert.match(html, /<option[^>]*value="diesel"[^>]*selected="">Diesel<\/option>/);
});

test("textarea preserves rows, native content and read-only state", () => {
  const html = render(Textarea, { id: "notes", label: "Notes", rows: 6, defaultValue: "Service complete", readOnly: true });
  assert.match(html, /<textarea[^>]*rows="6"/);
  assert.match(html, /readonly=""/i);
  assert.match(html, />Service complete<\/textarea>/);
  assert.match(render(Textarea, { label: "Notes" }), /rows="4"/);
});

test("control and wrapper class names and accessible name are preserved", () => {
  const html = render(Input, { "aria-label": "Search vehicles", type: "search", className: "search-control", fieldClassName: "toolbar-field", "aria-invalid": false });
  assert.match(html, /class="fmr-field toolbar-field"/);
  assert.match(html, /class="fmr-field__control search-control"/);
  assert.match(html, /aria-label="Search vehicles"/);
  assert.match(html, /aria-invalid="false"/);
});

test("untrusted text in hints and errors is escaped by React", () => {
  const html = render(Input, { label: "Name", error: "<script>alert(1)</script>" });
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
});

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let vite;
let Card;
let StatCard;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ default: Card } = await vite.ssrLoadModule("/src/shared/components/Card.jsx"));
  ({ default: StatCard } = await vite.ssrLoadModule("/src/shared/components/StatCard.jsx"));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

function render(Component, props, ...children) {
  return renderToStaticMarkup(createElement(Component, props, ...children));
}

test("card renders its children and preserves native attributes", () => {
  const html = render(Card, { id: "summary", className: "custom", "aria-label": "Summary" }, "Fleet information");
  assert.match(html, /class="fmr-card custom"/);
  assert.match(html, /id="summary"/);
  assert.match(html, /aria-label="Summary"/);
  assert.ok(html.includes("Fleet information"));
});

test("stat card exposes a semantic label and metric value including zero", () => {
  const html = render(StatCard, { label: "Available", value: 0 });
  assert.match(html, /<dl class="fmr-stat-card__metric">/);
  assert.match(html, /<dt class="fmr-stat-card__label">Available<\/dt>/);
  assert.match(html, /<dd class="fmr-stat-card__value">0<\/dd>/);
});

test("stat card keeps missing values distinct from actual zero", () => {
  for (const value of [null, undefined]) {
    assert.match(render(StatCard, { label: "Total", value }), />Not available<\/dd>/);
  }
});

test("stat card supports explicit status variants and defaults unknown variants", () => {
  for (const variant of ["neutral", "info", "success", "warning", "danger"]) {
    assert.ok(render(StatCard, { label: "Total", value: 1, variant }).includes(`fmr-stat-card--${variant}`));
  }
  assert.match(render(StatCard, { label: "Total", value: 1, variant: "invalid" }), /fmr-stat-card--neutral/);
});

test("stat card preserves optional detail and omits absent detail", () => {
  assert.match(render(StatCard, { label: "Budget", value: "100 RWF", detail: "Estimated" }), /fmr-stat-card__detail">Estimated<\/div>/);
  assert.doesNotMatch(render(StatCard, { label: "Total", value: 1 }), /fmr-stat-card__detail/);
});

test("card text and stat values are escaped by React", () => {
  for (const html of [
    render(Card, {}, "<script>bad</script>"),
    render(StatCard, { label: "<script>bad</script>", value: "<img src=x>" }),
  ]) {
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<img"));
  }
});

test("stat card supports metric attributes and an actionable detail without changing the legacy contract", () => {
  const html = render(StatCard, {
    label: "Pending applications",
    value: 0,
    valueAttributes: { "data-membership-count": "pending" },
    detail: createElement("button", { type: "button" }, "View pending applications"),
  });
  assert.match(html, /<dd data-membership-count="pending" class="fmr-stat-card__value">0<\/dd>/);
  assert.match(html, /<button type="button">View pending applications<\/button>/);
});

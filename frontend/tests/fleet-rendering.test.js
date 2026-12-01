import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

// Render actual JSX with the existing Vite/React toolchain.
// This suite exercises markup contracts, not browser interactions.
let vite;
let FleetOverview;
let FleetNavigation;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });

  ({ default: FleetOverview } = await vite.ssrLoadModule(
    "/src/features/fleet/components/FleetOverview.jsx",
  ));
  ({ default: FleetNavigation } = await vite.ssrLoadModule(
    "/src/features/fleet/components/FleetNavigation.jsx",
  ));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

test("fleet overview renders all four statistics, including zero", () => {
  const html = renderToStaticMarkup(createElement(FleetOverview, {
    availableVehicles: 0,
    vehiclesInuse: 12,
    vehiclesOutofService: 3,
    vehiclesInmaintenance: 5,
  }));

  assert.equal((html.match(/class="fmr-stat-card__metric"/g) || []).length, 4);
  for (const [label, value, variant] of [
    ["Available Vehicles", 0, "success"],
    ["Vehicles In Use", 12, "info"],
    ["Out of Service", 3, "danger"],
    ["Under Maintenance", 5, "warning"],
  ]) {
    assert.ok(html.includes(
      `<dt class="fmr-stat-card__label">${label}</dt><dd class="fmr-stat-card__value">${value}</dd>`,
    ), `Expected ${label} to display ${value}`);
    assert.ok(html.includes(`fmr-stat-card--${variant}`));
  }
});

test("fleet navigation exposes five explicitly typed buttons", () => {
  const html = renderToStaticMarkup(createElement(FleetNavigation, {
    fleetView: "overview",
    setFleetView: () => {},
  }));

  assert.ok(html.includes('aria-label="Fleet manager navigation"'));
  assert.equal((html.match(/<button type="button"/g) || []).length, 5);
  for (const label of ["Overview", "Vehicles", "Add Vehicle", "Maintenance", "Fuel Planning"]) {
    assert.ok(html.includes(`>${label}</button>`));
  }
});

test("fleet navigation renders exactly one active item for each valid view", () => {
  for (const [view, label] of [
    ["overview", "Overview"],
    ["vehicles", "Vehicles"],
    ["add-vehicle", "Add Vehicle"],
    ["maintenance", "Maintenance"],
    ["fuel-planning", "Fuel Planning"],
  ]) {
    const html = renderToStaticMarkup(createElement(FleetNavigation, {
      fleetView: view,
      setFleetView: () => {},
    }));

    assert.equal((html.match(/class="active"/g) || []).length, 1);
    assert.ok(html.includes(`class="active">${label}</button>`));
  }
});

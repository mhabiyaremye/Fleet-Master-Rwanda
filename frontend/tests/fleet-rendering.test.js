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
let VehicleManagementPanel;
let FleetLoadState;
let VehicleRegistration;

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
  ({ default: VehicleManagementPanel } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleManagementPanel.jsx"));
  ({ default: FleetLoadState } = await vite.ssrLoadModule("/src/features/fleet/components/FleetLoadState.jsx"));
  ({ default: VehicleRegistration } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleRegistration.jsx"));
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

test("vehicle list shows semantic status labels and a neutral fallback", () => {
  const vehicles = [
    { vehicle_id: 1, plate_number: "TEST-1", status: "available" },
    { vehicle_id: 2, plate_number: "TEST-2", status: "maintenance" },
    { vehicle_id: 3, plate_number: "TEST-3", status: "unrecognized" },
  ];
  const html = renderToStaticMarkup(createElement(VehicleManagementPanel, { vehicles, filteredVehicles: vehicles, vehicleStatusFilter: "all" }));
  assert.match(html, /fmr-status-badge--success/);
  assert.match(html, /fmr-status-badge--warning/);
  assert.match(html, /fmr-status-badge--neutral/);
  assert.ok(html.includes("Unknown"));
  assert.doesNotMatch(html, /No vehicles registered|No matching vehicles/);
});

test("vehicle list distinguishes an empty fleet from unmatched filters", () => {
  const empty = renderToStaticMarkup(createElement(VehicleManagementPanel, { vehicles: [], filteredVehicles: [], vehicleStatusFilter: "all" }));
  assert.ok(empty.includes("No vehicles registered"));
  assert.ok(!empty.includes("Clear search and filters"));
  const filtered = renderToStaticMarkup(createElement(VehicleManagementPanel, { vehicles: [{ vehicle_id: 1 }], filteredVehicles: [], vehicleStatusFilter: "maintenance" }));
  assert.ok(filtered.includes("No matching vehicles"));
  assert.ok(filtered.includes("Clear search and filters"));
});

test("fleet loading and error states present different feedback", () => {
  const loading = renderToStaticMarkup(createElement(FleetLoadState, { state: "loading" }));
  assert.ok(loading.includes("Loading fleet"));
  assert.ok(!loading.includes("Retry loading"));
  const failure = renderToStaticMarkup(createElement(FleetLoadState, { state: "error", message: "Unable to load", onRetry: () => {} }));
  assert.match(failure, /role="alert"/);
  assert.ok(failure.includes("Retry loading"));
  assert.equal(renderToStaticMarkup(createElement(FleetLoadState, { state: "ready" })), "");
});

test("vehicle registration exposes labeled required fields and numeric constraints", () => {
  const html = renderToStaticMarkup(createElement(VehicleRegistration));
  for (const id of ["plate-number", "vehicle-make", "vehicle-model", "vehicle-year", "current-odometer"]) {
    assert.ok(html.includes(`for="${id}"`));
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.equal((html.match(/required=""/g) || []).length, 5);
  assert.match(html, /min="1980"/);
  assert.match(html, /max="2147483647"/);
  assert.match(html, /type="submit"/);
});

test("vehicle registration loading state disables submission and fields", () => {
  const html = renderToStaticMarkup(createElement(VehicleRegistration, { saving: true }));
  assert.equal((html.match(/disabled=""/g) || []).length, 6);
  assert.match(html, /aria-busy="true"/);
  assert.ok(html.includes("Registering"));
});

test("vehicle registration distinguishes errors from success", () => {
  const failure = renderToStaticMarkup(createElement(VehicleRegistration, { error: "Registration rejected" }));
  assert.match(failure, /role="alert"/);
  assert.ok(failure.includes("Registration rejected"));
  const success = renderToStaticMarkup(createElement(VehicleRegistration, { success: "Vehicle registered" }));
  assert.match(success, /role="status"/);
  assert.ok(success.includes("Vehicle registered"));
});

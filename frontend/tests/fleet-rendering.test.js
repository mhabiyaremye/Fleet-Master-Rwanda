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
let TripPlanner;
let DocumentDirectory;
let MessageComposer;
let FinancialWorkspace;
let DriverDocuments;
let TripLifecycle;
let FleetNavigation;
let VehicleManagementPanel;
let FleetLoadState;
let VehicleRegistration;
let VehicleDialogs;
let VehicleProfile;
let DriverProfile;
let DriverDirectory;
let VehicleMaintenanceHistory;
let VehicleDocuments;
let MaintenancePanel;
let FuelPlanningPanel;
let buildFuelPlan;

before(async () => {
  vite = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
  });

  ({ default: FinancialWorkspace } = await vite.ssrLoadModule("/src/features/fleet/finance/FinancialWorkspace.jsx"));
  ({ MessageComposer } = await vite.ssrLoadModule("/src/features/fleet/communications/CommunicationWorkspace.jsx"));
  ({ DocumentDirectory } = await vite.ssrLoadModule("/src/features/fleet/documents/DocumentWorkspace.jsx"));
  ({ default: DriverDocuments } = await vite.ssrLoadModule("/src/features/fleet/documents/DriverDocuments.jsx"));
  ({ TripPlanner } = await vite.ssrLoadModule("/src/features/fleet/trips/TripWorkspace.jsx"));
  ({ default: TripLifecycle } = await vite.ssrLoadModule("/src/features/fleet/trips/TripLifecycle.jsx"));
  ({ default: FleetOverview } = await vite.ssrLoadModule(
    "/src/features/fleet/components/FleetOverview.jsx",
  ));
  ({ default: FleetNavigation } = await vite.ssrLoadModule(
    "/src/features/fleet/components/FleetNavigation.jsx",
  ));
  ({ default: VehicleManagementPanel } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleManagementPanel.jsx"));
  ({ default: FleetLoadState } = await vite.ssrLoadModule("/src/features/fleet/components/FleetLoadState.jsx"));
  ({ default: VehicleRegistration } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleRegistration.jsx"));
  ({ default: VehicleDialogs } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleDialogs.jsx"));
  ({ default: VehicleProfile, VehicleMaintenanceHistory } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleProfile.jsx"));
  ({ default: DriverProfile } = await vite.ssrLoadModule("/src/features/fleet/drivers/DriverProfile.jsx"));
  ({ DriverDirectory } = await vite.ssrLoadModule("/src/features/fleet/drivers/DriverWorkspace.jsx"));
  ({ default: VehicleDocuments } = await vite.ssrLoadModule("/src/features/fleet/vehicles/VehicleDocuments.jsx"));
  ({ default: MaintenancePanel } = await vite.ssrLoadModule("/src/features/fleet/maintenance/MaintenancePanel.jsx"));
  ({ default: FuelPlanningPanel } = await vite.ssrLoadModule("/src/features/fleet/fuel-planning/FuelPlanningPanel.jsx"));
  ({ buildFuelPlan } = await vite.ssrLoadModule("/src/features/fleet/fuel-planning/fuel-plan.js"));
}, { timeout: 30000 });

after(async () => {
  await vite?.close();
});

test("fleet overview derives six metrics and actionable controls from real vehicle records", () => {
  const html = renderToStaticMarkup(createElement(FleetOverview, { vehicles:[
    {vehicle_id:1, plate_number:"TEST-001",status:"available"},
    {vehicle_id:2, plate_number:"TEST-002",status:"in use",assigned_driver_id:"D-1",firstname:"Test",lastname:"Driver"},
    {vehicle_id:3, plate_number:"TEST-003",status:"maintenance"},
    {vehicle_id:4, plate_number:"TEST-004",status:"unrecognized"},
  ] }));
  assert.equal((html.match(/class="fmr-stat-card__metric"/g) || []).length, 6);
  for (const [label,value] of [["Total vehicles",4],["Available",1],["In use",1],["Under maintenance",1],["Out of service",0],["Fleet availability","25%"]]) {
    assert.ok(html.includes(`<dt class="fmr-stat-card__label">${label}</dt><dd class="fmr-stat-card__value">${value}</dd>`), label);
  }
  assert.ok(html.includes("TEST-003"));
  assert.ok(html.includes("TEST-004"));
  assert.ok(html.includes("Test Driver"));
  assert.ok(html.includes("Not connected"));
  assert.ok(html.includes('aria-label="View TEST-003"'));
  assert.ok(html.includes('aria-label="View available"'));
  assert.doesNotMatch(html,/historical utilization|Driving licence/);
});

test("empty fleet availability is undefined, not zero percent, and unconnected services are not represented as zero", () => {
  const html=renderToStaticMarkup(createElement(FleetOverview,{vehicles:[]}));
  assert.ok(html.includes("Not applicable"));
  assert.ok(html.includes("No vehicles registered yet."));
  assert.ok(html.includes("No driver references in the loaded vehicle records."));
  assert.equal((html.match(/Not connected/g)||[]).length,4);
  assert.doesNotMatch(html,/>0%<|No pending approvals/);
});

test("fleet navigation exposes ten explicitly typed buttons", () => {
  const html = renderToStaticMarkup(createElement(FleetNavigation, {
    fleetView: "overview",
    setFleetView: () => {},
  }));

  assert.ok(html.includes('aria-label="Fleet manager navigation"'));
  for (const label of ["Operations", "Fleet resources", "Financial operations"]) assert.ok(html.includes(`role="group" aria-label="${label}"`));
  assert.doesNotMatch(html, /Driver management|Financial approvals|GPS tracking/);
  assert.equal((html.match(/<button type="button"/g) || []).length, 10);
  for (const label of ["Overview", "Trips", "Communications", "Vehicles", "Drivers", "Documents", "Add Vehicle", "Maintenance", "Fuel Planning", "Financial Requests"]) {
    assert.ok(html.includes(`<span>${label}</span></button>`));
  }
});

test("fleet navigation renders exactly one active item for each valid view", () => {
  for (const [view, label] of [
    ["overview", "Overview"],
    ["trips", "Trips"],
    ["communications", "Communications"],
    ["vehicles", "Vehicles"],
    ["drivers", "Drivers"],
    ["documents", "Documents"],
    ["add-vehicle", "Add Vehicle"],
    ["maintenance", "Maintenance"],
    ["fuel-planning", "Fuel Planning"],
    ["financial-requests", "Financial Requests"],
  ]) {
    const html = renderToStaticMarkup(createElement(FleetNavigation, {
      fleetView: view,
      setFleetView: () => {},
    }));

    assert.equal((html.match(/class="active"/g) || []).length, 1);
    assert.match(html, /class="active" aria-current="page"><svg[^>]*data-icon=/);
    assert.ok(html.includes(`<span>${label}</span></button>`));
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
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
  assert.ok(renderToStaticMarkup(createElement(FleetLoadState, { state: "ready" })).includes("Refresh fleet records"));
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

test("independent vehicle profile contains vehicle identity, separate sections, and only eligible assignment actions", () => {
  const vehicle = { vehicle_id: 1, plate_number: "TEST-1", status: "available", assigned_driver_id: null, current_odometer: 0, driver_licence:"PRIVATE-LICENCE", national_id:"PRIVATE-ID" };
  const html = renderToStaticMarkup(createElement(VehicleProfile, { vehicle }));
  assert.match(html, /aria-label="Vehicle profile"/);
  assert.doesNotMatch(html, /<dialog|PRIVATE-LICENCE|PRIVATE-ID/);
  assert.ok(html.includes("Assign driver"));
  assert.ok(!html.includes("Unassign driver"));
  for(const title of ["Documents","Assignments","Maintenance","Fuel records","Trips","GPS tracking","0 km"]) assert.ok(html.includes(title), title);
  const maintenance = renderToStaticMarkup(createElement(VehicleProfile, { vehicle: { ...vehicle, status: "maintenance" } }));
  assert.ok(!maintenance.includes(">Assign driver<"));
});

test("profile replaces directory results without leaking other vehicles or private driver documents", () => {
  const vehicle={vehicle_id:1,plate_number:"SCOPED-1",status:"in use",assigned_driver_id:"D-1",firstname:"Test",lastname:"Driver",driver_licence:"SECRET"};
  const html=renderToStaticMarkup(createElement(VehicleManagementPanel,{vehicleDetails:vehicle,vehicles:[vehicle,{vehicle_id:2,plate_number:"OTHER-VEHICLE"}],filteredVehicles:[vehicle,{vehicle_id:2,plate_number:"OTHER-VEHICLE"}]}));
  assert.ok(html.includes("SCOPED-1"));
  assert.ok(html.includes("D-1"));
  assert.ok(html.includes("Unassign driver"));
  assert.doesNotMatch(html,/OTHER-VEHICLE|SECRET|vehicle-search-results/);
});

test("vehicle document selection is explicitly local and upload disabled", () => {
  const html=renderToStaticMarkup(createElement(VehicleDocuments,{vehicleId:1,plate:"TEST-1"}));
  assert.ok(html.includes('data-document-owner="1"'));
  assert.ok(html.includes('type="file"'));
  assert.ok(html.includes("No upload takes place"));
  assert.ok(html.includes("Contrôle Technique"));
  assert.match(html, /<button[^>]*disabled=""[^>]*>.*Upload unavailable/);
});

test("profile maintenance history differentiates unloaded, error, empty and returned records", () => {
  const render=props=>renderToStaticMarkup(createElement(VehicleMaintenanceHistory,{records:[],...props}));
  assert.ok(render({}).includes("History has not been retrieved"));
  assert.ok(render({loading:true}).includes("Loading maintenance history"));
  assert.ok(render({error:"Request failed"}).includes("Retry history"));
  assert.ok(render({ready:true}).includes("No maintenance records"));
  assert.ok(render({ready:true,records:[{maintenance_id:1,status:"completed",maintenance_type:"Sample service",cost:"15000",odometer_reading:0}]}).includes("15,000 RWF"));
});

test("assignment displays distinct driver loading and empty states", () => {
  const selectedVehicle = { vehicle_id: 1, plate_number: "TEST-1", status: "available" };
  const loading = renderToStaticMarkup(createElement(VehicleDialogs, { selectedVehicle, driversLoading: true }));
  assert.ok(loading.includes("Loading approved drivers"));
  assert.ok(!loading.includes("No approved drivers found"));
  const empty = renderToStaticMarkup(createElement(VehicleDialogs, { selectedVehicle, driversLoaded: true }));
  assert.ok(empty.includes("No approved drivers found"));
});
test("pending assignment disables close and submission", () => {
  const html = renderToStaticMarkup(createElement(VehicleDialogs, { selectedVehicle: { plate_number: "TEST-1", status: "available" }, assignmentSaving: true, driversLoaded: true, selectedEmployee: "D-1", employees: [{ employee_id: "D-1", firstname: "Test", lastname: "Driver" }] }));
  assert.match(html, /aria-busy="true"/);
  assert.ok(html.includes("Assigning"));
  assert.equal((html.match(/disabled=""/g) || []).length, 4);
});

test("maintenance distinguishes loading, failed and genuinely empty history", () => {
  const props = { vehicles: [{ vehicle_id: 1, plate_number: "TEST", status: "available", current_odometer: 10 }], maintenanceVehicleId: "1" };
  const render = (state) => renderToStaticMarkup(createElement(MaintenancePanel, { ...props, ...state }));
  assert.ok(render({ maintenanceLoading: true }).includes("Loading maintenance history"));
  assert.ok(!render({ maintenanceLoading: true }).includes("No maintenance records"));
  assert.ok(render({ maintenanceHistoryError: "History failed" }).includes("Retry history"));
  assert.ok(render({ maintenanceHistoryReady: true }).includes("No maintenance records"));
});

test("maintenance shows readiness action only for latest completed record", () => {
  const records = [1, 2].map((id) => ({ maintenance_id: id, vehicle_id: 1, status: "completed", created_at: `2026-12-0${id}T00:00:00Z`, odometer_reading: 10, cost: "0" }));
  const html = renderToStaticMarkup(createElement(MaintenancePanel, { vehicles: [{ vehicle_id: 1, status: "maintenance", current_odometer: 10 }], maintenanceVehicleId: "1", maintenanceHistoryReady: true, maintenanceRecords: records, handleConfirmVehicleReady:()=>{} }));
  assert.equal((html.match(/>Confirm vehicle ready</g) || []).length, 1);
  assert.ok(!html.includes(">Complete maintenance<"));
});

test("fuel planning separates failed draft retrieval from an empty result", () => {
  const props = { vehicles: [], fuelPlan: buildFuelPlan([]), savedFuelDrafts: [] };
  const render = state => renderToStaticMarkup(createElement(FuelPlanningPanel, { ...props, ...state }));
  assert.ok(render({ fuelDraftsMessage: "Drafts failed" }).includes("Drafts failed"));
  assert.ok(!render({ fuelDraftsMessage: "Drafts failed" }).includes("No saved drafts"));
  assert.ok(render({ fuelDraftsReady: true }).includes("No saved drafts"));
});
test("fuel form exposes uncertainty review before another save", () => {
  const vehicles = [{ vehicle_id: 1, plate_number: "TEST", status: "available" }];
  const html = renderToStaticMarkup(createElement(FuelPlanningPanel, { vehicles, fuelPlan: buildFuelPlan(vehicles), savedFuelDrafts: [], fuelNeedsReview: true, fuelDraftsReady: true }));
  assert.ok(html.includes("I have reviewed the saved drafts"));
  assert.match(html, /type="submit"[^>]*disabled=""/);
});

test("fleet navigation disables every view while a write is pending", () => {
  const html = renderToStaticMarkup(createElement(FleetNavigation, { fleetView: "vehicles", disabled: true }));
  assert.equal((html.match(/disabled=""/g) || []).length, 10);
});

test("fleet refresh and retry controls cannot interrupt pending operations", () => {
  for (const state of ["ready", "error"]) {
    const html = renderToStaticMarkup(createElement(FleetLoadState, { state, busy: true }));
    assert.match(html, /<button[^>]*disabled=""/);
  }
});

test("vehicle list provides a section heading and announces filtered record counts", () => {
  const html = renderToStaticMarkup(createElement(VehicleManagementPanel, { vehicles: [], filteredVehicles: [], vehicleStatusFilter: "all" }));
  assert.match(html, /<h2[^>]*>Vehicles<\/h2>/);
  assert.match(html, /class="vehicle-search-results" role="status"/);
});

test("fleet navigation and metrics use decorative inline icons without replacing labels", () => {
  const navigation = renderToStaticMarkup(createElement(FleetNavigation, { fleetView: "overview" }));
  assert.equal((navigation.match(/<svg /g) || []).length, 10);
  assert.equal((navigation.match(/aria-hidden="true" focusable="false"/g) || []).length, 10);
  const overview = renderToStaticMarkup(createElement(FleetOverview, { vehicles: [
    { vehicle_id: 1, status: "available" }, { vehicle_id: 2, status: "maintenance" }
  ] }));
  assert.equal((overview.match(/class="fmr-stat-card__icon"/g) || []).length, 6);
  assert.ok(overview.includes('data-icon="maintenance"'));
  assert.ok(overview.includes("Under maintenance"));
  assert.equal((overview.match(/<svg /g) || []).length, (overview.match(/aria-hidden="true" focusable="false"/g) || []).length);
});

test("vehicle directory table presents actual details, assigned driver and accessible actions", () => {
  const vehicles = [
    { vehicle_id: 1, plate_number: "TEST-1", make: "Toyota", model: "RAV4", year: 2022, current_odometer: 0, status: "in use", assigned_driver_id: "D-1", firstname: "Test", lastname: "Driver" },
    { vehicle_id: 2, plate_number: "TEST-2", status: "available", assigned_driver_id: null }
  ];
  const html = renderToStaticMarkup(createElement(VehicleManagementPanel, { vehicles, filteredVehicles: vehicles, vehicleStatusFilter: "all" }));
  assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,2);
  for (const label of ["Toyota RAV4","2022","0 km","Test Driver","Unassigned","Not available"]) assert.ok(html.includes(label), label);
  assert.ok(html.includes('aria-label="View details for TEST-1"'));
  assert.ok(html.includes('aria-label="Vehicle directory"'));
  assert.doesNotMatch(html, /class="vehicle-header"|class="vehicle-row"/);
});

test("maintenance table separates status and record identity without changing readiness action", () => {
  const records = [{ maintenance_id: 1, vehicle_id: 1, maintenance_type: "Routine Service", status: "completed", created_at:"2026-12-01", odometer_reading:0, cost:"0", description:"Inspection completed" }];
  const html = renderToStaticMarkup(createElement(MaintenancePanel, { vehicles:[{vehicle_id:1,plate_number:"TEST-1",status:"maintenance",current_odometer:0}], maintenanceVehicleId:"1", maintenanceHistoryReady:true, maintenanceRecords:records, handleConfirmVehicleReady:()=>{} }));
  assert.ok(html.includes("Routine Service"));
  assert.ok(html.includes("Awaiting readiness"));
  assert.ok(html.includes("0 RWF"));
  assert.ok(html.includes("Confirm vehicle ready"));
  assert.match(html,/<table aria-label="Maintenance history"/);
});
test("fuel budget overview includes semantic icons and explicit vehicle inclusion labels", () => {
  const vehicles=[{vehicle_id:1,plate_number:"TEST-1",status:"available",make:"Toyota",model:"Rush"}];
  const html=renderToStaticMarkup(createElement(FuelPlanningPanel,{vehicles,fuelPlan:buildFuelPlan(vehicles),savedFuelDrafts:[]}));
  assert.ok(html.includes('data-icon="wallet"'));
  assert.ok(html.includes('data-icon="electricity"'));
  assert.ok(html.includes("Include TEST-1"));
  assert.ok(html.includes("Save fuel budget draft"));
  assert.ok(html.includes("Saving does not submit a proposal to Finance"));
});

test("driver directory shows approved accounts but does not infer eligibility",()=>{
  const drivers=[{employee_id:"D-2",firstname:"Sample",lastname:"Driver"},{employee_id:"D-3",firstname:"Other",lastname:"Driver"}];
  const vehicles=[{vehicle_id:2,plate_number:"TEST-002",assigned_driver_id:"D-2"}];
  const html=renderToStaticMarkup(createElement(DriverDirectory,{drivers,vehicles}));
  assert.ok(html.includes("Showing 2 of 2 approved drivers"));
  assert.ok(html.includes("TEST-002"));
  assert.ok(html.includes("No vehicle reference"));
  assert.ok(html.includes("Not established"));
  assert.ok(html.includes('aria-label="Open driver D-2"'));
  assert.doesNotMatch(html,/>Available<|>Eligible</);
});
test("driver profile retrieves only its own custody and whitelisted identity fields",()=>{
  const driver={employee_id:"D-2",firstname:"Sample",lastname:"Driver",national_id:"PRIVATE",licence:"PRIVATE-LICENCE"};
  const vehicles=[{vehicle_id:2,plate_number:"TEST-002",assigned_driver_id:"D-2",status:"in use"},{vehicle_id:3,plate_number:"OTHER-VEHICLE",assigned_driver_id:"D-3"}];
  const html=renderToStaticMarkup(createElement(DriverProfile,{driver,vehicles}));
  assert.ok(html.includes('data-driver-id="D-2"'));
  assert.ok(html.includes("TEST-002"));
  assert.ok(html.includes("Driving licence"));
  assert.ok(html.includes("Not established"));
  assert.doesNotMatch(html,/OTHER-VEHICLE|PRIVATE/);
});

test("trip planner uses recorded resources and discloses unavailable persistence",()=>{
  const html=renderToStaticMarkup(createElement(TripPlanner,{vehicles:[{vehicle_id:1,plate_number:"TEST-READY",status:"available"},{vehicle_id:2,plate_number:"TEST-UNSAFE",status:"maintenance"}],drivers:[{employee_id:"D-1",firstname:"Sample",lastname:"Driver"}],driverState:"ready"}));
  assert.ok(html.includes("TEST-READY"));assert.ok(html.includes("D-1"));assert.doesNotMatch(html,/TEST-UNSAFE/);assert.ok(html.includes("No trip is saved or submitted"));assert.ok(html.includes("Submit trip unavailable"));assert.ok(html.includes('for="trip-purpose"'));
});

test("trip lifecycle exposes six sections without fabricated financial decisions or enabled writes",()=>{
  const html=renderToStaticMarkup(createElement(TripLifecycle));
  for(const label of ["Authorization","Scheduling and dispatch","Trip execution","Completion","Reconciliation","Trip history","Finance Manager","Not retrieved","Request authorization unavailable"]) assert.ok(html.includes(label),label);
  assert.equal((html.match(/aria-pressed="true"/g)||[]).length,1);
  assert.match(html,/<button[^>]*disabled=""[^>]*>.*Request authorization unavailable/);
  assert.doesNotMatch(html,/>Approved<|>Paid<|>Dispatched</);
});

test("document directory initially exposes vehicle owners without driver identities",()=>{const html=renderToStaticMarkup(createElement(DocumentDirectory,{vehicles:[{vehicle_id:1,plate_number:"TEST-1"}],drivers:[{employee_id:"PRIVATE-DRIVER",firstname:"Sample",lastname:"Driver"}],driverState:"ready"}));assert.ok(html.includes("TEST-1"));assert.doesNotMatch(html,/PRIVATE-DRIVER|data-document-owner=/);assert.ok(html.includes("No files have been retrieved"));});
test("driver document review is owner scoped and cannot upload or verify",()=>{const html=renderToStaticMarkup(createElement(DriverDocuments,{employeeId:"D-1"}));assert.ok(html.includes('data-driver-document-owner="D-1"'));assert.doesNotMatch(html,/type="file"|carte jaune/);assert.equal((html.match(/disabled=""/g)||[]).length,4);});

test("contextual driver composer locks recipient and never enables sending",()=>{const driver={employee_id:"D-1",firstname:"Sample",lastname:"Driver"};const html=renderToStaticMarkup(createElement(MessageComposer,{fixedDriver:driver,drivers:[driver,{employee_id:"OTHER",firstname:"Other",lastname:"Driver"}]}));assert.ok(html.includes('data-message-owner="D-1"'));assert.ok(html.includes("Document request"));assert.doesNotMatch(html,/OTHER|Recipient driver|Finance<\/span>/);assert.match(html,/<button[^>]*disabled=""[^>]*>.*Send message unavailable/);});

test("financial workspace displays genuine fuel proposals without enabling approval or submission",()=>{const html=renderToStaticMarkup(createElement(FinancialWorkspace,{ready:true,drafts:[{proposal_id:12,budget_month:"2026-12",status:"draft",justification:"Sample",items:[{is_included:true,estimated_cost:"123.45"}]}]}));assert.ok(html.includes("Proposal #12"));assert.ok(html.includes("123.45 RWF"));assert.ok(html.includes("New requests are local previews only"));assert.match(html,/<button[^>]*disabled=""[^>]*>.*Submit financial request unavailable/);});
test("financial loading and empty proposal states remain distinct",()=>{assert.doesNotMatch(renderToStaticMarkup(createElement(FinancialWorkspace,{loading:true})),/No fuel proposals returned/);assert.ok(renderToStaticMarkup(createElement(FinancialWorkspace,{ready:true})).includes("No fuel proposals returned"));});

test("maintenance authorization is vehicle scoped and never invents an approved amount",()=>{const html=renderToStaticMarkup(createElement(MaintenancePanel,{vehicles:[{vehicle_id:1,plate_number:"TEST-1",status:"available",current_odometer:10}],maintenanceVehicleId:"1",maintenanceHistoryReady:true}));assert.ok(html.includes('data-authorization-vehicle="1"'));assert.ok(html.includes("No verified Finance authorization"));assert.ok(html.includes("Operational safety"));assert.match(html,/<button[^>]*disabled=""[^>]*>.*Start authorized work unavailable/);});
test("financial handoff preselects only an existing vehicle",()=>{const html=renderToStaticMarkup(createElement(FinancialWorkspace,{vehicles:[{vehicle_id:1,plate_number:"TEST-1"},{vehicle_id:2,plate_number:"TEST-2"}],initialVehicleId:"2"}));assert.match(html,/<option value="2" selected="">TEST-2/);});

test("vehicle and driver directories bound large lists to fifteen rows without exposing private data",()=>{const vehicles=Array.from({length:100},(_,i)=>({vehicle_id:i+1,plate_number:"PLATE-"+i,status:"available",driver_licence:"SECRET"}));const drivers=Array.from({length:100},(_,i)=>({employee_id:"D-"+i,firstname:"Test",lastname:"Driver",licence:"SECRET"}));for(const html of [renderToStaticMarkup(createElement(VehicleManagementPanel,{vehicles,filteredVehicles:vehicles,vehicleStatusFilter:"all"})),renderToStaticMarkup(createElement(DriverDirectory,{drivers,vehicles}))]){assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);assert.ok(html.includes("1–15 of 100 records"));assert.doesNotMatch(html,/SECRET/);}});

test("maintenance register bounds large histories and keeps latest actionable record on first page",()=>{const records=Array.from({length:100},(_,i)=>({maintenance_id:i+1,vehicle_id:1,maintenance_type:"Service "+i,status:"completed",created_at:new Date(Date.UTC(2026,0,i+1)).toISOString(),odometer_reading:i,cost:"0",ready_confirmed_at:i===99?null:"2026-05-01"}));const html=renderToStaticMarkup(createElement(MaintenancePanel,{vehicles:[{vehicle_id:1,plate_number:"TEST",status:"maintenance",current_odometer:100}],maintenanceVehicleId:"1",maintenanceHistoryReady:true,maintenanceRecords:records,handleConfirmVehicleReady:()=>{}}));assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);assert.ok(html.includes("1–15 of 100 records"));assert.equal((html.match(/>Confirm vehicle ready</g)||[]).length,1);assert.ok(html.includes("Service 99"));});

test("fuel budget pagination preserves full-fleet estimates and payload",()=>{const vehicles=Array.from({length:100},(_,i)=>({vehicle_id:i+1,plate_number:"TEST-"+(i+1),status:"available"}));const entries=Object.fromEntries(vehicles.map(v=>[v.vehicle_id,{requestedLitres:"10",pricePerLitre:"100"}]));const plan=buildFuelPlan(vehicles,entries);const html=renderToStaticMarkup(createElement(FuelPlanningPanel,{vehicles,fuelPlan:plan,savedFuelDrafts:[]}));assert.equal(plan.items.length,100);assert.equal(plan.total,10000000n);assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);assert.ok(html.includes("100,000.00 RWF"));assert.ok(html.includes("1–15 of 100 records"));});

test("financial register paginates real proposals while totals cover all recorded drafts",()=>{const drafts=Array.from({length:100},(_,i)=>({proposal_id:i+1,budget_month:"2026-12",status:i===99?"approved":"draft",justification:"Sample",items:[{is_included:true,estimated_cost:"100.00"}]}));const html=renderToStaticMarkup(createElement(FinancialWorkspace,{ready:true,drafts}));assert.match(html,/<table aria-label="Financial request register"/);assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);assert.ok(html.includes("9,900.00 RWF"));assert.ok(html.includes("1–15 of 100 records"));assert.doesNotMatch(html,/Actual expenditure/);});
test("failed financial retrieval does not expose stale proposal totals",()=>{const html=renderToStaticMarkup(createElement(FinancialWorkspace,{ready:true,error:"Unavailable",drafts:[{proposal_id:1,budget_month:"2026-12",status:"draft",items:[{is_included:true,estimated_cost:"123.45"}]}]}));assert.doesNotMatch(html,/123\.45 RWF|<table aria-label="Financial request register"/);assert.ok(html.includes("Not available"));});

test("document owner register is paginated and initially vehicle scoped",()=>{const vehicles=Array.from({length:100},(_,i)=>({vehicle_id:i+1,plate_number:"TEST-"+(i+1)}));const html=renderToStaticMarkup(createElement(DocumentDirectory,{vehicles,drivers:[{employee_id:"PRIVATE-DRIVER",firstname:"Sample",lastname:"Driver"}],driverState:"ready"}));assert.match(html,/<table aria-label="Vehicle document owners"/);assert.equal((html.match(/<tbody(?:\s[^>]*)?>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);assert.ok(html.includes("1–15 of 100 records"));assert.doesNotMatch(html,/PRIVATE-DRIVER|data-driver-document-owner=/);});

test("role overview actions remain independent and expose trip expense preparation",async()=>{const {DriverContent}=await vite.ssrLoadModule("/src/features/driver/DriverDashboard.jsx");const {FinanceContent}=await vite.ssrLoadModule("/src/features/finance/FinanceDashboard.jsx");const driver=renderToStaticMarkup(createElement(DriverContent,{section:"overview",profile:{name:"Sample Driver"},onNavigate:()=>{}}));const finance=renderToStaticMarkup(createElement(FinanceContent,{section:"overview",onNavigate:()=>{}}));assert.match(driver,/Open Trip expense requests/);assert.match(driver,/accommodation, meals/);assert.doesNotMatch(driver,/Open Financial decisions|Open Budget requests/);assert.match(finance,/Open Trip budgets and expenses/);assert.match(finance,/Open Financial decisions/);assert.doesNotMatch(finance,/Open My documents|Open Assigned vehicle/);assert.match(finance,/No balances or queue counts are inferred/);});

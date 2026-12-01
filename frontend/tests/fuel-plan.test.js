import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFuelPlan, formatHundredths, savedDraftTotal, readFuelDrafts, readSavedFuelDraft } from "../src/features/fleet/fuel-planning/fuel-plan.js";
const vehicles = [{ vehicle_id: 1, status: "available" }, { vehicle_id: 2, status: "in use" }, { vehicle_id: 3, status: "maintenance" }];
const response = (data, ok = true) => ({ ok, json: async () => data });
test("hybrid estimates include both energy types and exclude maintenance by default", () => {
  const result = buildFuelPlan(vehicles, { 1: { requestedLitres: "10.25", pricePerLitre: "1800", requestedKwh: "2", pricePerKwh: "250" }, 2: { requestedKwh: "5", pricePerKwh: "250", requestedLitres: "99" }, 3: { requestedLitres: "1000", pricePerLitre: "1800" } }, { 1: "hybrid", 2: "electric" });
  assert.equal(result.valid, true);
  assert.equal(result.includedCount, 2);
  assert.equal(result.fuel, 1025n);
  assert.equal(result.electricity, 700n);
  assert.equal(result.total, 2020000n);
  assert.equal(result.items[2].requested_litres, 0);
  assert.equal(result.items[1].requested_litres, 0);
});
test("fuel estimates round combined item cost once to hundredths", () => {
  const result = buildFuelPlan(vehicles.slice(0, 1), { 1: { requestedLitres: "0.05", pricePerLitre: "0.10", requestedKwh: "0.05", pricePerKwh: "0.10" } }, { 1: "hybrid" });
  assert.equal(result.total, 1n);
  assert.equal(formatHundredths(result.total), "0.01");
});
test("invalid values or oversized line costs cannot create a save payload", () => {
  for (const value of ["-1", "1.234", "1e3", "10000000000", "Infinity"]) {
    assert.equal(buildFuelPlan(vehicles.slice(0, 1), { 1: { requestedLitres: value } }).valid, false);
  }
  assert.equal(buildFuelPlan(vehicles.slice(0, 1), { 1: { requestedLitres: "9999999999.99", pricePerLitre: "9999999999.99" } }).valid, false);
});
test("saved draft totals ignore excluded items and preserve cents", () => {
  assert.equal(savedDraftTotal([{ is_included: true, estimated_cost: "12.34" }, { is_included: false, estimated_cost: "90.00" }]), 1234n);
});
test("draft retrieval and save confirmation reject malformed results", async () => {
  const proposal = { proposal_id: 1, budget_month: "2026-12-01", justification: "Test", status: "draft" };
  assert.deepEqual(await readFuelDrafts(response({ success: true, proposals: [] })), []);
  assert.deepEqual(await readSavedFuelDraft(response({ success: true, proposal })), proposal);
  await assert.rejects(readFuelDrafts(response({ success: true, proposals: [{ ...proposal, items: null }] })));
  await assert.rejects(readSavedFuelDraft(response({ success: true, proposal: { ...proposal, status: "approved" } })));
  await assert.rejects(readSavedFuelDraft(response({ success: true, proposal }, false)));
});

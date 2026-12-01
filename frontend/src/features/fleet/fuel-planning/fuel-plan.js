const energyTypes = new Set(["petrol", "diesel", "electric", "hybrid"]);
const MAX_COST_CENTS = 99999999999999n;
const fields = ["requestedLitres", "pricePerLitre", "requestedKwh", "pricePerKwh"];
export const MAX_FUEL_VALUE = "9999999999.99";

// Parse NUMERIC(12,2) values exactly as integer hundredths.
function hundredths(value) {
  if (value === "" || value == null) return 0n;
  if (!["string", "number"].includes(typeof value)) return null;
  const text = String(value);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function formatHundredths(value) {
  if (typeof value !== "bigint") return "Not available";
  const whole = value / 100n;
  const fraction = (value % 100n).toString().padStart(2, "0");
  return whole.toLocaleString("en-RW") + "." + fraction;
}
export function buildFuelPlan(vehicles, entries = {}, types = {}, included = {}) {
  let fuel = 0n, electricity = 0n, total = 0n, includedCount = 0;
  const groups = Object.fromEntries([...energyTypes].map(type => [type, { litres: 0n, kwh: 0n, cost: 0n }]));
  const rows = vehicles.map(vehicle => {
    const id = vehicle.vehicle_id;
    const entry = entries[id] || {};
    const energyType = types[id] || "diesel";
    const isIncluded = included[id] ?? !["out of service", "maintenance"].includes(vehicle.status);
    const usesFuel = ["petrol", "diesel", "hybrid"].includes(energyType);
    const usesElectricity = ["electric", "hybrid"].includes(energyType);
    const amounts = fields.map((field, index) =>
      isIncluded && (index < 2 ? usesFuel : usesElectricity) ? hundredths(entry[field]) : 0n);
    const [litres, price, kwh, electricPrice] = amounts;
    const valid = energyTypes.has(energyType) && amounts.every(value => value !== null);
    // Round the combined cost once per item, consistent with NUMERIC(14,2).
    const cost = valid ? (litres * price + kwh * electricPrice + 50n) / 100n : null;
    const ok = valid && cost <= MAX_COST_CENTS;
    if (isIncluded) {
      includedCount += 1;
      if (ok) {
        fuel += litres; electricity += kwh; total += cost;
        groups[energyType].litres += litres;
        groups[energyType].kwh += kwh;
        groups[energyType].cost += cost;
      }
    }
    const item = ok ? {
      vehicle_id: id, energy_type: energyType, is_included: isIncluded,
      requested_litres: Number(litres) / 100, price_per_litre: Number(price) / 100,
      requested_kwh: Number(kwh) / 100, price_per_kwh: Number(electricPrice) / 100,
    } : null;
    return { vehicle, entry, energyType, isIncluded, usesFuel, usesElectricity, cost: ok ? cost : null, valid: ok, item };
  });
  const valid = rows.every(row => row.valid);
  return { rows, valid, includedCount, fuel, electricity, total, groups, items: valid ? rows.map(row => row.item) : [] };
}

const positiveId = value => Number.isSafeInteger(value) && value > 0;
function validDraft(draft) {
  return draft && positiveId(draft.proposal_id) && typeof draft.budget_month === "string" &&
    typeof draft.justification === "string" && ["draft", "submitted", "approved", "rejected"].includes(draft.status);
}
function costHundredths(value) {
  if (!["string", "number"].includes(typeof value)) return null;
  const text = String(value);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function savedDraftTotal(items) {
  return items.reduce((total, item) => total + (item.is_included ? costHundredths(item.estimated_cost) ?? 0n : 0n), 0n);
}
export async function readFuelDrafts(response) {
  if (!response.ok) throw new Error("Draft retrieval failed");
  const data = await response.json();
  if (data?.success !== true || !Array.isArray(data.proposals) ||
      !data.proposals.every(draft => validDraft(draft) && Array.isArray(draft.items) &&
        draft.items.every(item => item && positiveId(item.vehicle_id) && typeof item.is_included === "boolean" &&
          energyTypes.has(item.energy_type) && costHundredths(item.estimated_cost) !== null))) throw new Error("Invalid drafts");
  return data.proposals;
}
export async function readSavedFuelDraft(response) {
  if (!response.ok) throw new Error("Draft save failed");
  const data = await response.json();
  if (data?.success !== true || !validDraft(data.proposal) || data.proposal.status !== "draft") throw new Error("Invalid save confirmation");
  return data.proposal;
}

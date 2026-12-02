import Card from "../../../shared/components/Card.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import StatCard from "../../../shared/components/StatCard.jsx";
import Input from "../../../shared/components/Input.jsx";
import Textarea from "../../../shared/components/Textarea.jsx";
import Select from "../../../shared/components/Select.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import { describeVehicleStatus } from "../vehicles/vehicle-status.js";
import { MAX_FUEL_VALUE, formatHundredths, savedDraftTotal } from "./fuel-plan.js";
import "./fuel-planning-panel.css";

const money = value => `${formatHundredths(value)} RWF`;
const energyLabels = { petrol: "Petrol", diesel: "Diesel", electric: "Electric", hybrid: "Hybrid" };

export default function FuelPlanningPanel({
  fuelBudgetMonth, fuelPlan, fuelDraftsLoading, fuelDraftsReady, fuelDraftsMessage,
  fuelJustification, fuelMessage, fuelSuccess, fuelSaving, fuelNeedsReview, onAcknowledgeReview,
  handleFuelEntryChange, handleSaveFuelDraft, handleSelectFuelDraft, loadFuelDrafts,
  savedFuelDrafts, selectedFuelDraft, setFuelBudgetMonth, setFuelEnergyTypes,
  setFuelIncluded, setFuelJustification, clearFuelFeedback, setSelectedFuelDraft, vehicles,
}) {
  const { rows, valid, includedCount, fuel, electricity, total, groups } = fuelPlan;
  const busy = fuelSaving;
  return (
    <section className="fuel-planning-section fmr-fuel" aria-label="Monthly fuel planning">
      <header className="fuel-planning-header"><h2>Monthly fuel planning</h2><p>Estimate energy requirements and prepare a draft budget. Saving does not submit a proposal to Finance.</p></header>
      <div className="fmr-fuel__summary">
        <StatCard icon="vehicle" label="Vehicles included" value={includedCount} />
        <StatCard icon="fuel" label="Fuel required" value={valid ? `${formatHundredths(fuel)} L` : null} />
        <StatCard icon="electricity" label="Electricity required" value={valid ? `${formatHundredths(electricity)} kWh` : null} />
        <StatCard icon="wallet" label="Estimated budget" value={valid ? money(total) : null} variant="info" />
      </div>
      {valid && <div className="fmr-fuel__summary">{Object.entries(groups).filter(([, group]) => group.litres > 0n || group.kwh > 0n).map(([type, group]) =>
        <StatCard key={type} icon={type === "electric" ? "electricity" : "fuel"} label={`${energyLabels[type]} budget`} value={money(group.cost)} detail={`${formatHundredths(group.litres)} L · ${formatHundredths(group.kwh)} kWh`} />)}</div>}
      <form className="fmr-fuel__form" onSubmit={handleSaveFuelDraft}>
        <Card className="fmr-fuel__fields">
          <div className="fmr-fuel__section-heading"><span className="fmr-fuel__icon"><Icon name="wallet" /></span><h3>Budget information</h3></div>
          <Input id="fuel-budget-month" label="Budget month" type="month" required disabled={busy} value={fuelBudgetMonth} onChange={event => { setFuelBudgetMonth(event.target.value); clearFuelFeedback(); }} />
          <Textarea id="fuel-justification" label="Operational justification" required disabled={busy} value={fuelJustification} onChange={event => { setFuelJustification(event.target.value); clearFuelFeedback(); }} />
        </Card>
        <h3>Vehicle energy requirements</h3>
        <p className="fmr-fuel__note">Choose vehicles, energy types and estimated prices. Excluded vehicles contribute zero to the saved draft.</p>
        {vehicles.length === 0 && <EmptyState title="No vehicles registered" description="Add vehicles before preparing a budget." />}
        <div className="fmr-fuel__vehicles">
        {rows.map(({ vehicle, entry, energyType, isIncluded, usesFuel, usesElectricity, cost, valid: rowValid }) => {
          const id = vehicle.vehicle_id;
          const status = describeVehicleStatus(vehicle.status);
          const field = (key, label) => <Input key={key} id={`fuel-${key}-${id}`} label={label} type="number" min="0" max={MAX_FUEL_VALUE} step="0.01" value={entry[key] ?? ""} disabled={busy || !isIncluded} onChange={event => handleFuelEntryChange(id, key, event.target.value)} />;
          return (
            <Card key={id} className="fmr-fuel__vehicle" data-included={isIncluded ? "true" : "false"}>
              <div className="fmr-fuel__vehicle-identity"><span className="fmr-fuel__icon"><Icon name="vehicle" /></span><div><h4>{vehicle.plate_number}</h4><p>{vehicle.make} {vehicle.model}</p></div></div>
              <div className="fmr-fuel__vehicle-heading">
                <label><input type="checkbox" checked={isIncluded} disabled={busy} onChange={event => { setFuelIncluded(current => ({ ...current, [id]: event.target.checked })); clearFuelFeedback(); }} /> <span>Include {vehicle.plate_number}</span></label>
                <StatusBadge variant={status.variant}>{status.label}</StatusBadge>
              </div>
              <Select id={`energy-type-${id}`} label="Energy type" value={energyType} disabled={busy || !isIncluded} onChange={event => { setFuelEnergyTypes(current => ({ ...current, [id]: event.target.value })); clearFuelFeedback(); }}>
                {Object.entries(energyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
              <div className="fmr-fuel__inputs">
                {usesFuel && <>{field("requestedLitres", "Requested litres")}{field("pricePerLitre", "Price per litre (RWF)")}</>}
                {usesElectricity && <>{field("requestedKwh", "Requested electricity (kWh)")}{field("pricePerKwh", "Price per kWh (RWF)")}</>}
              </div>
              {!rowValid && <Alert variant="error">Enter nonnegative quantities and prices with up to two decimal places. The estimated cost must fit the supported budget limit.</Alert>}
              <div className="fmr-fuel__estimate">Estimated cost <strong>{rowValid ? money(cost) : "Not available"}</strong></div>
            </Card>
          );
        })}
        </div>
        <Alert variant="error">{fuelMessage}</Alert>
        <Alert variant="success">{fuelSuccess}</Alert>
        {fuelNeedsReview && <Alert variant="warning">Review saved drafts before saving again. A previous request may already have created a draft.</Alert>}
        <Button icon="check" type="submit" loading={busy} loadingLabel="Saving draft…" disabled={!valid || includedCount === 0 || fuelNeedsReview}>Save fuel budget draft</Button>
      </form>
      <Card className="fmr-fuel__saved">
        <div className="fmr-fuel__vehicle-heading"><div className="fmr-fuel__section-heading"><span className="fmr-fuel__icon"><Icon name="details" /></span><h3>Saved fuel budget drafts</h3></div><Button icon="refresh" variant="secondary" onClick={loadFuelDrafts} loading={fuelDraftsLoading} disabled={busy}>Refresh drafts</Button></div>
        {fuelDraftsLoading && <Alert variant="info">Loading saved drafts…</Alert>}
        <Alert variant="error">{fuelDraftsMessage}</Alert>
        {fuelDraftsReady && !fuelDraftsLoading && savedFuelDrafts.length === 0 && <EmptyState title="No saved drafts" description="Saved monthly budgets will appear here." />}
        {fuelDraftsReady && savedFuelDrafts.map(draft => <article className="fmr-fuel__draft" key={draft.proposal_id}>
          <div><h4>Proposal #{draft.proposal_id} · {String(draft.budget_month).slice(0, 7)}</h4><p>{draft.items.filter(item => item.is_included).length} vehicles included · {money(savedDraftTotal(draft.items))}</p><StatusBadge variant="neutral">{draft.status}</StatusBadge></div>
          <Button icon="details" variant="secondary" onClick={() => handleSelectFuelDraft(draft)}>Review draft</Button>
        </article>)}
        {fuelDraftsReady && !fuelDraftsLoading && fuelNeedsReview && <Button variant="outline" onClick={onAcknowledgeReview}>I have reviewed the saved drafts</Button>}
        {fuelDraftsReady && selectedFuelDraft && <div className="fmr-fuel__details">
          <h3>Proposal #{selectedFuelDraft.proposal_id} details</h3>
          <p>{selectedFuelDraft.justification}</p>
          {selectedFuelDraft.items.map(item => <article className="fmr-fuel__draft" key={item.vehicle_id}>
            <div><h4>{item.plate_number} — {item.make} {item.model}</h4><p>{energyLabels[item.energy_type]} · {item.is_included ? "Included" : "Excluded"}</p>
            <p>Fuel: {item.requested_litres} L × {item.price_per_litre} RWF</p><p>Electricity: {item.requested_kwh} kWh × {item.price_per_kwh} RWF</p>
            <strong>{money(savedDraftTotal([item]))}</strong></div>
          </article>)}
          <Button variant="secondary" onClick={() => setSelectedFuelDraft(null)}>Close details</Button>
          <Button variant="secondary" disabled>Submit to Finance unavailable</Button>
        </div>}
      </Card>
    </section>
  );
}

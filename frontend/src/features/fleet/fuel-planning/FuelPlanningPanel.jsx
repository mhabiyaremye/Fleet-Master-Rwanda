import Card from "../../../shared/components/Card.jsx";
import DataTable from "../../../shared/components/DataTable.jsx";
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
      {valid && Object.values(groups).some(g=>g.litres>0n||g.kwh>0n)&&<Card><h3>Energy budget breakdown</h3><dl className="fmr-fuel__breakdown">{Object.entries(groups).filter(([,g])=>g.litres>0n||g.kwh>0n).map(([type,g])=><div key={type}><dt>{energyLabels[type]}<small>{formatHundredths(g.litres)} L · {formatHundredths(g.kwh)} kWh</small></dt><dd>{money(g.cost)}</dd></div>)}</dl></Card>}
      <form className="fmr-fuel__form" onSubmit={handleSaveFuelDraft}>
        <Card className="fmr-fuel__fields">
          <div className="fmr-fuel__section-heading"><span className="fmr-fuel__icon"><Icon name="wallet" /></span><h3>Budget information</h3></div>
          <Input id="fuel-budget-month" label="Budget month" type="month" required disabled={busy} value={fuelBudgetMonth} onChange={event => { setFuelBudgetMonth(event.target.value); clearFuelFeedback(); }} />
          <Textarea id="fuel-justification" label="Operational justification" required disabled={busy} value={fuelJustification} onChange={event => { setFuelJustification(event.target.value); clearFuelFeedback(); }} />
        </Card>
        <h3>Vehicle energy requirements</h3>
        <p className="fmr-fuel__note">Choose vehicles, energy types and estimated prices. Excluded vehicles contribute zero to the saved draft.</p>
        {vehicles.length === 0 && <EmptyState title="No vehicles registered" description="Add vehicles before preparing a budget." />}
        {rows.length>0&&<DataTable label="Vehicle energy requirements" rows={rows} rowKey={r=>r.vehicle.vehicle_id} columns={[
          {id:"vehicle",label:"Vehicle",render:({vehicle})=>{const status=describeVehicleStatus(vehicle.status);return <div className="fmr-fuel__table-identity"><strong>{vehicle.plate_number}</strong><span>{vehicle.make} {vehicle.model}</span><StatusBadge variant={status.variant}>{status.label}</StatusBadge></div>;}},
          {id:"include",label:"Include",render:({vehicle,isIncluded})=><label className="fmr-fuel__table-check"><input type="checkbox" checked={isIncluded} disabled={busy} aria-label={"Include "+vehicle.plate_number} onChange={event=>{setFuelIncluded(current=>({...current,[vehicle.vehicle_id]:event.target.checked}));clearFuelFeedback();}}/><span>{isIncluded?"Included":"Excluded"}</span></label>},
          {id:"energy",label:"Energy type",render:({vehicle,energyType,isIncluded})=><Select id={"energy-type-"+vehicle.vehicle_id} label={"Energy type — "+vehicle.plate_number} value={energyType} disabled={busy||!isIncluded} onChange={event=>{setFuelEnergyTypes(current=>({...current,[vehicle.vehicle_id]:event.target.value}));clearFuelFeedback();}}>{Object.entries(energyLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select>},
          ...[["requestedLitres","Requested litres","usesFuel"],["pricePerLitre","Price/litre (RWF)","usesFuel"],["requestedKwh","Electricity (kWh)","usesElectricity"],["pricePerKwh","Price/kWh (RWF)","usesElectricity"]].map(([key,label,flag])=>({id:key,label,render:row=>row[flag]?<Input id={"fuel-"+key+"-"+row.vehicle.vehicle_id} label={label+" — "+row.vehicle.plate_number} type="number" min="0" max={MAX_FUEL_VALUE} step="0.01" value={row.entry[key]??""} disabled={busy||!row.isIncluded} onChange={event=>handleFuelEntryChange(row.vehicle.vehicle_id,key,event.target.value)}/>:"—"})),
          {id:"cost",label:"Estimated cost",render:r=>r.valid?<strong className="fmr-fuel__table-cost">{money(r.cost)}</strong>:<span role="alert">Invalid quantities, prices or cost</span>},
        ]}/>}
        {!valid&&<Alert variant="error">One or more vehicle entries are invalid. Review all pages before saving. Enter nonnegative quantities and prices with up to two decimal places and within supported limits.</Alert>}
        <p className="fmr-fuel__note">Totals and saved items include the entire fleet, not just the visible page.</p>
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
        {fuelDraftsReady&&!fuelDraftsLoading&&!fuelDraftsMessage&&savedFuelDrafts.length>0&&<DataTable label="Saved fuel budget register" rows={[...savedFuelDrafts].sort((a,b)=>String(b.budget_month).localeCompare(String(a.budget_month))||b.proposal_id-a.proposal_id)} rowKey={d=>d.proposal_id} columns={[
          {id:"reference",label:"Reference",render:d=><strong>Proposal #{d.proposal_id}</strong>},
          {id:"month",label:"Month",render:d=>String(d.budget_month).slice(0,7)},
          {id:"count",label:"Included vehicles",render:d=>d.items.filter(i=>i.is_included).length},
          {id:"total",label:"Estimated budget",render:d=>money(savedDraftTotal(d.items))},
          {id:"status",label:"Status",render:d=><StatusBadge variant="neutral">{d.status}</StatusBadge>},
          {id:"action",label:"Actions",render:d=><Button icon="details" size="sm" variant="secondary" disabled={busy} onClick={()=>handleSelectFuelDraft(d)}>Review draft</Button>},
        ]}/>}
        {fuelDraftsReady && !fuelDraftsLoading && fuelNeedsReview && <Button variant="outline" onClick={onAcknowledgeReview}>I have reviewed the saved drafts</Button>}
        {fuelDraftsReady && selectedFuelDraft && <div className="fmr-fuel__details">
          <h3>Proposal #{selectedFuelDraft.proposal_id} details</h3>
          <p>{selectedFuelDraft.justification}</p>
          {selectedFuelDraft.items.length>0&&<DataTable key={selectedFuelDraft.proposal_id} label="Saved budget vehicle items" rows={selectedFuelDraft.items} rowKey={i=>i.vehicle_id} columns={[
            {id:"vehicle",label:"Vehicle",render:i=><strong>{i.plate_number} — {i.make} {i.model}</strong>},
            {id:"energy",label:"Energy",render:i=>energyLabels[i.energy_type]},
            {id:"included",label:"Inclusion",render:i=>i.is_included?"Included":"Excluded"},
            {id:"fuel",label:"Fuel",render:i=>i.requested_litres+" L × "+i.price_per_litre+" RWF"},
            {id:"electricity",label:"Electricity",render:i=>i.requested_kwh+" kWh × "+i.price_per_kwh+" RWF"},
            {id:"total",label:"Estimated cost",render:i=>money(savedDraftTotal([i]))},
          ]}/>}
          <Button variant="secondary" onClick={() => setSelectedFuelDraft(null)}>Close details</Button>
          <Button variant="secondary" disabled>Submit to Finance unavailable</Button>
        </div>}
      </Card>
    </section>
  );
}

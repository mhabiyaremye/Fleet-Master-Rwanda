import { useMemo } from "react";
import StatCard from "../../../shared/components/StatCard.jsx";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import { describeVehicleStatus } from "../vehicles/vehicle-status.js";
import { buildFleetOverview } from "./fleet-overview.js";
import "./fleet-overview.css";

const number = new Intl.NumberFormat("en-RW");
const display = value => typeof value === "string" ? value.trim() : "";
const plate = vehicle => display(vehicle.plate_number) || "Registration not recorded";
const model = vehicle => [display(vehicle.make), display(vehicle.model)].filter(Boolean).join(" ") || "Make and model not recorded";
const driver = vehicle => [display(vehicle.firstname), display(vehicle.lastname)].filter(Boolean).join(" ") || "Driver name not available";
const limit = 5;

function VehicleSummary({ vehicle, onOpen, assignment = false, busy }) {
  const status = describeVehicleStatus(vehicle.status);
  return <li className="fmr-operations__record">
    <span className="fmr-operations__record-icon"><Icon name={assignment ? "users" : "vehicle"} /></span>
    <div className="fmr-operations__record-main">
      <strong>{plate(vehicle)}</strong><p>{model(vehicle)}</p>
      {assignment && <p>Assigned driver: {driver(vehicle)} ({vehicle.assigned_driver_id})</p>}
      <StatusBadge variant={status.variant}>{status.label}</StatusBadge>
    </div>
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => onOpen(vehicle.vehicle_id)} aria-label={"View " + plate(vehicle)}>View vehicle</Button>
  </li>;
}

export default function FleetOverview({ vehicles, onNavigate, onFilter, onOpenVehicle, busy = false }) {
  const snapshot = useMemo(() => buildFleetOverview(vehicles), [vehicles]);
  const { total, distribution, availability, attention, assigned } = snapshot;
  const metric = (status, label, value, icon, variant) => <StatCard key={status} label={label} value={value} icon={icon} variant={variant}
    detail={<Button variant="ghost" size="sm" disabled={busy} onClick={() => onFilter(status)} aria-label={"View " + label.toLowerCase()}>View vehicles</Button>} />;
  return <section className="fmr-fleet-overview fmr-operations" aria-label="Fleet overview">
    <header className="fmr-fleet-overview__header">
      <h2>Fleet operations overview</h2>
      <p>Current fleet status, assignments and vehicles requiring attention. Based on the latest loaded vehicle records.</p>
    </header>
    <div className="fleet-status-overview">
      {metric("all", "Total vehicles", number.format(total), "vehicle", "neutral")}
      {distribution.filter(item => item.status !== "unknown").map(item =>
        metric(item.status, item.label, number.format(item.count), item.icon, item.variant))}
      <StatCard label="Fleet availability" value={availability === null ? "Not applicable" : availability + "%"} icon="overview" variant="info"
        detail="Share of registered vehicles recorded as available." />
    </div>
    <section className="fmr-operations__actions" aria-label="Quick actions">
      <h3>Quick actions</h3>
      <div className="fmr-operations__action-grid">
        <Button variant="secondary" icon="add" disabled={busy} onClick={() => onNavigate("add-vehicle")}>Register vehicle</Button>
        <Button variant="secondary" icon="vehicle" disabled={busy} onClick={() => onFilter("all")}>Browse vehicles</Button>
        <Button variant="secondary" icon="maintenance" disabled={busy} onClick={() => onNavigate("maintenance")}>Manage maintenance</Button>
        <Button variant="secondary" icon="route" disabled={busy} onClick={() => onNavigate("trips")}>Plan trip</Button>
        <Button variant="secondary" icon="mail" disabled={busy} onClick={() => onNavigate("communications")}>Prepare message</Button>
        <Button variant="secondary" icon="wallet" disabled={busy} onClick={() => onNavigate("financial-requests")}>Review financial requests</Button>
        <Button variant="secondary" icon="fuel" disabled={busy} onClick={() => onNavigate("fuel-planning")}>Prepare fuel budget</Button>
      </div>
    </section>
    <Card className="fmr-operations__distribution">
      <h3>Fleet distribution</h3>
      <p>{number.format(total)} registered {total === 1 ? "vehicle" : "vehicles"}</p>
      {total > 0 && <div className="fmr-operations__bar" aria-hidden="true">
        {distribution.filter(item => item.count > 0).map(item => <span key={item.status} data-tone={item.variant} style={{ width: item.count * 100 / total + "%" }} />)}
      </div>}
      <div className="fmr-operations__legend" aria-label="Vehicle status breakdown">
        {distribution.map(item => <Button key={item.status} variant="ghost" size="sm" disabled={busy}
          className="fmr-operations__legend-item" onClick={() => onFilter(item.status)}>
          <span className="fmr-operations__dot" data-tone={item.variant} aria-hidden="true" />
          <span>{item.label}</span><strong>{number.format(item.count)}</strong>
        </Button>)}
      </div>
    </Card>
    <div className="fmr-operations__panels">
      <Card className="fmr-operations__panel">
        <h3>Vehicles requiring attention</h3>
        <p>{number.format(attention.length)} records marked out of service, in maintenance or with an unknown status.</p>
        {attention.length ? <ul className="fmr-operations__records">{attention.slice(0,limit).map(vehicle =>
          <VehicleSummary key={vehicle.vehicle_id} vehicle={vehicle} onOpen={onOpenVehicle} busy={busy} />)}</ul> :
          <p className="fmr-operations__empty">{total ? "No vehicles in these recorded status categories." : "No vehicles registered yet."}</p>}
        {attention.length > limit && <Button variant="secondary" disabled={busy} onClick={() => onFilter("all")}>Browse all fleet records</Button>}
      </Card>
      <Card className="fmr-operations__panel">
        <h3>Current vehicle assignments</h3>
        <p>{number.format(assigned.length)} vehicle records have a driver reference. Driver eligibility is not established by this summary.</p>
        {assigned.length ? <ul className="fmr-operations__records">{assigned.slice(0,limit).map(vehicle =>
          <VehicleSummary key={vehicle.vehicle_id} vehicle={vehicle} onOpen={onOpenVehicle} busy={busy} assignment />)}</ul> :
          <p className="fmr-operations__empty">No driver references in the loaded vehicle records.</p>}
        {assigned.length > limit && <Button variant="secondary" disabled={busy} onClick={() => onFilter("all")}>Browse all vehicle assignments</Button>}
      </Card>
    </div>
    <Card className="fmr-operations__pending">
      <h3>Upcoming operational services</h3>
      <p>These records are not connected yet. Counts and decisions will appear only when their services are available.</p>
      <div className="fmr-operations__pending-grid">
        {[["wallet","Financial approvals"],["identity","Driver document reviews"],["shield","Compliance renewals"],["mail","Notifications and messages"]].map(([icon,label]) =>
          <div key={label}><Icon name={icon}/><span>{label}<small>Not connected</small></span></div>)}
      </div>
    </Card>
  </section>;
}

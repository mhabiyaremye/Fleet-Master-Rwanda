import { useEffect, useId, useRef, useState } from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import { describeVehicleStatus } from "./vehicle-status.js";
import VehicleDocuments from "./VehicleDocuments.jsx";
import "./vehicle-profile.css";

const sections = [
  ["overview","Overview","overview"], ["documents","Documents","details"],
  ["assignments","Assignments","users"], ["maintenance","Maintenance","maintenance"],
  ["fuel","Fuel records","fuel"], ["trips","Trips","route"], ["gps","GPS tracking","location"],
];
const integer = new Intl.NumberFormat("en-RW");
const money = new Intl.NumberFormat("en-RW",{ maximumFractionDigits:2 });
const text = value => typeof value === "string" && value.trim() ? value.trim() : "Not recorded";
const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0,10) : "Not recorded";
const odometer = value => Number.isSafeInteger(value) && value >= 0 ? integer.format(value) + " km" : "Not recorded";
function cost(value) {
  return (typeof value === "number" || (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value))) && Number.isFinite(Number(value)) && Number(value)>=0
    ? money.format(Number(value)) + " RWF" : "Not recorded";
}
function Details({ fields }) {
  return <dl className="fmr-vehicle-profile__details">
    {fields.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function VehicleMaintenanceHistory({ records, loading, ready, error, onRetry, onManage, busy }) {
  return <Card className="fmr-vehicle-profile__section">
    <h3>Vehicle maintenance history</h3>
    <p>Service and repair records for this vehicle only.</p>
    <Button icon="maintenance" variant="secondary" onClick={onManage} disabled={busy}>Manage this vehicle's maintenance</Button>
    {loading ? <Alert variant="info">Loading maintenance history…</Alert> : error ?
      <><Alert variant="error">{error}</Alert><Button variant="secondary" icon="refresh" onClick={onRetry} disabled={busy}>Retry history</Button></> :
      ready ? (records.length ? <div className="fmr-vehicle-profile__records">{records.map(record =>
        <article key={record.maintenance_id} className="fmr-vehicle-profile__record">
          <h4>{text(record.maintenance_type)}</h4>
          <StatusBadge variant={record.status==="in progress" || (record.status==="completed" && !record.ready_confirmed_at) ? "warning" : record.status==="completed" ? "success" : "neutral"}>
            {record.status==="completed" && !record.ready_confirmed_at ? "Awaiting readiness" : record.status==="completed" ? "Completed" : record.status==="in progress" ? "In progress" : "Cancelled"}
          </StatusBadge>
          <p>{text(record.description)}</p>
          <Details fields={[["Service date",date(record.maintenance_date)],["Odometer",odometer(record.odometer_reading)],["Recorded cost",cost(record.cost)],["Readiness confirmed",date(record.ready_confirmed_at)]]}/>
        </article>)}</div> : <EmptyState title="No maintenance records" description="No service records were returned for this vehicle." />) :
      <p>History has not been retrieved.</p>}
  </Card>;
}

export default function VehicleProfile({
  vehicle, onBack, onOpenDriver, onAssign, onUnassign, unassignMessage, unassigningVehicleId, busy=false,
  onLoadMaintenance, onManageMaintenance, maintenanceRecords=[], maintenanceLoading=false,
  maintenanceHistoryReady=false, maintenanceHistoryError="",
}) {
  const [section,setSection] = useState("overview");
  const heading = useRef(null);
  const sectionId = useId();
  useEffect(() => { heading.current?.focus(); }, []);
  const status = describeVehicleStatus(vehicle.status);
  const plate = text(vehicle.plate_number);
  const driverName = [vehicle.firstname,vehicle.lastname].filter(value => typeof value==="string" && value.trim()).join(" ");
  const unassigned = unassignMessage==="Driver unassigned successfully.";
  const unassignError = Boolean(unassignMessage && !unassigned);
  function select(next) {
    if (busy || next===section) return;
    setSection(next);
    if(next==="maintenance") onLoadMaintenance(vehicle.vehicle_id);
  }
  const assignment=<Card className="fmr-vehicle-profile__section">
    <h3>Current driver assignment</h3>
    {vehicle.assigned_driver_id ? <div className="fmr-vehicle-profile__reference">
      <Icon name="user"/><div><strong>{driverName || "Driver name unavailable"}</strong><p>Employee reference: {vehicle.assigned_driver_id}</p></div>
      </div> : <p>No driver assigned.</p>}
    <p>Driver licence and personal documents belong to the independent driver profile.</p>
    {vehicle.assigned_driver_id && onOpenDriver && <Button variant="secondary" icon="user" disabled={busy} onClick={()=>onOpenDriver(vehicle.assigned_driver_id)}>Open driver profile</Button>}
    <Alert variant="success">{unassigned ? unassignMessage : ""}</Alert>
    <Alert variant="error">{unassignError ? unassignMessage : ""}</Alert>
    <div className="fmr-vehicle-profile__actions">
      {!vehicle.assigned_driver_id && vehicle.status==="available" && <Button icon="users" disabled={busy} onClick={onAssign}>Assign driver</Button>}
      {vehicle.assigned_driver_id && vehicle.status==="in use" && <Button variant="danger" disabled={busy || unassignError} loading={unassigningVehicleId===vehicle.vehicle_id} loadingLabel="Unassigning…" onClick={()=>onUnassign(vehicle)}>Unassign driver</Button>}
    </div>
    {section==="assignments" && <div className="fmr-vehicle-profile__unconnected"><strong>Assignment history</strong><p>Not connected. Historical custody records require a vehicle-specific retrieval endpoint.</p></div>}
  </Card>;
  return <section className="fmr-vehicle-profile" aria-label="Vehicle profile" data-vehicle-id={vehicle.vehicle_id}>
    <div className="fmr-vehicle-profile__back"><Button variant="secondary" icon="back" disabled={busy} onClick={onBack}>Back to vehicles</Button><span>Vehicles / {plate}</span></div>
    <Card className="fmr-vehicle-profile__identity">
      <span className="fmr-vehicle-profile__symbol"><Icon name="vehicle"/></span>
      <div><h2 tabIndex={-1} ref={heading}>{plate}</h2><p>{text(vehicle.make)} · {text(vehicle.model)}</p><p>{odometer(vehicle.current_odometer)}</p></div>
      <StatusBadge variant={status.variant}>{status.label}</StatusBadge>
    </Card>
    <nav className="fmr-vehicle-profile__tabs" aria-label="Vehicle profile sections">
      {sections.map(([id,label,icon]) => <Button key={id} icon={icon} variant={section===id ? "primary":"secondary"} aria-pressed={section===id} aria-controls={sectionId} disabled={busy} onClick={()=>select(id)}>{label}</Button>)}
    </nav>
    <div id={sectionId} className="fmr-vehicle-profile__body" aria-label={sections.find(item=>item[0]===section)[1]}>
      {section==="overview" && <>
        <Card className="fmr-vehicle-profile__section">
          <h3>Vehicle information</h3>
          <Details fields={[["Registration number",plate],["Manufacturer",text(vehicle.make)],["Model",text(vehicle.model)],["Year",Number.isSafeInteger(vehicle.year)?vehicle.year:"Not recorded"],["Current odometer",odometer(vehicle.current_odometer)],["Operational status",status.label]]}/>
        </Card>
        <Card className="fmr-vehicle-profile__section"><h3>Additional specifications &amp; ownership</h3><p>Not connected. VIN, vehicle category, fuel or energy type, seating/load capacity and ownership records require additional vehicle fields.</p></Card>
        {assignment}
      </>}
      {section==="documents" && <VehicleDocuments vehicleId={vehicle.vehicle_id} plate={plate}/>}
      {section==="assignments" && assignment}
      {section==="maintenance" && <VehicleMaintenanceHistory records={maintenanceRecords} loading={maintenanceLoading} ready={maintenanceHistoryReady} error={maintenanceHistoryError}
        onRetry={()=>onLoadMaintenance(vehicle.vehicle_id)} onManage={()=>onManageMaintenance(vehicle.vehicle_id)} busy={busy}/>}
      {section==="fuel" && <Card className="fmr-vehicle-profile__section"><h3>Fuel records</h3><p>Not connected. Vehicle-specific fuel transactions, receipts, consumption and allocated budget will appear here. Existing fleet-wide budget drafts remain in Fuel Planning.</p></Card>}
      {section==="trips" && <Card className="fmr-vehicle-profile__section"><h3>Vehicle trip history</h3><p>Not connected. Assigned and completed journeys will be retrieved by vehicle identifier.</p></Card>}
      {section==="gps" && <Card className="fmr-vehicle-profile__section"><h3>GPS tracking</h3><p>Planned integration. Device registration, last reported position and journey history are not yet available. No location data is collected by this page.</p></Card>}
    </div>
  </section>;
}

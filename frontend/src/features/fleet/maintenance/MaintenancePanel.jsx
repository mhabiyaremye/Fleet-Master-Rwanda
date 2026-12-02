import Card from "../../../shared/components/Card.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import Select from "../../../shared/components/Select.jsx";
import Input from "../../../shared/components/Input.jsx";
import Textarea from "../../../shared/components/Textarea.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import { describeVehicleStatus } from "../vehicles/vehicle-status.js";
import { maintenanceActions } from "./maintenance-workflow.js";
import MaintenanceAuthorization from "./MaintenanceAuthorization.jsx";
import "./maintenance-panel.css";

const types = ["Routine Service", "Oil Change", "Repair", "Tire Replacement", "Inspection", "Other"];
const dateText = (value) => value ? String(value).slice(0, 10) : "Not recorded";

export default function MaintenancePanel({
  vehicles = [], maintenanceVehicleId = "", maintenanceRecords = [],
  maintenanceMessage, maintenanceLoading, maintenanceHistoryReady, maintenanceHistoryError,
  maintenanceSuccess, maintenanceSaving,
  maintenanceType, setMaintenanceType, maintenanceDescription, setMaintenanceDescription,
  maintenanceDate, setMaintenanceDate, maintenanceOdometer, setMaintenanceOdometer,
  maintenanceCost, setMaintenanceCost, handleLoadMaintenanceHistory,
  handleStartMaintenance, handleCompleteMaintenance, handleConfirmVehicleReady, onPrepareBudget,
}) {
  const vehicle = vehicles.find((item) => item.vehicle_id === Number(maintenanceVehicleId));
  const status = describeVehicleStatus(vehicle?.status);
  const actions = maintenanceActions(vehicle, maintenanceRecords);
  const busy = Boolean(maintenanceSaving);
  const formDisabled = busy || maintenanceLoading || !maintenanceHistoryReady || !actions.canStart;
  return (
    <section className="maintenance-section fmr-maintenance" aria-label="Vehicle maintenance">
      <header className="maintenance-header">
        <h2>Vehicle maintenance</h2>
        <p>Manage service records, repairs and return-to-service confirmations.</p>
      </header>
      <Card className="fmr-maintenance__selector">
        <div className="fmr-maintenance__section-heading"><span className="fmr-maintenance__icon"><Icon name="vehicle" /></span><h3>Vehicle selection</h3></div>
        <Select label="Select vehicle" id="maintenance-vehicle" value={maintenanceVehicleId} disabled={busy}
          onChange={(event) => handleLoadMaintenanceHistory(event.target.value)}>
          <option value="">Choose a vehicle</option>
          {vehicles.map((item) => <option key={item.vehicle_id} value={item.vehicle_id}>{item.plate_number} — {item.make} {item.model}</option>)}
        </Select>
        {vehicle && <div className="fmr-maintenance__vehicle"><div><strong>{vehicle.plate_number}</strong><p>{vehicle.make} {vehicle.model}</p></div><StatusBadge variant={status.variant}>{status.label}</StatusBadge><dl><dt>Current odometer</dt><dd>{vehicle.current_odometer ?? "Not available"}{vehicle.current_odometer != null ? " km" : ""}</dd></dl></div>}
      </Card>
      {vehicle && <MaintenanceAuthorization vehicle={vehicle} busy={busy||maintenanceLoading} onPrepareBudget={onPrepareBudget}/>}
      <Alert variant="error">{maintenanceMessage}</Alert>
      <Alert variant="success">{maintenanceSuccess}</Alert>
      {vehicle && (
        <Card className="fmr-maintenance__start">
          <div className="fmr-maintenance__section-heading"><span className="fmr-maintenance__icon"><Icon name="maintenance" /></span><h3>Record maintenance (existing workflow)</h3></div>
          <Alert variant="warning">Legacy recording workflow: not a Finance-authorized work order. Do not use this form to bypass financial approval.</Alert>
          {vehicle.status === "in use" && <Alert variant="warning">Starting maintenance will release the assigned driver and remove the vehicle from service.</Alert>}
          {!actions.canStart && <Alert variant="info">This vehicle is not currently eligible to start another maintenance record.</Alert>}
          <form className="fmr-maintenance__form" onSubmit={handleStartMaintenance}>
            <Select label="Maintenance type" id="maintenance-type" required value={maintenanceType} disabled={formDisabled}
              onChange={(event) => setMaintenanceType(event.target.value)}>
              <option value="">Select maintenance type</option>
              {types.map((type) => <option key={type} value={type}>{type}</option>)}
            </Select>
            <Input label="Maintenance date" id="maintenance-date" type="date" required value={maintenanceDate} disabled={formDisabled}
              onChange={(event) => setMaintenanceDate(event.target.value)} />
            <Input label="Odometer reading (km)" id="maintenance-odometer" type="number" required min={vehicle.current_odometer} max={2147483647} step={1} value={maintenanceOdometer} disabled={formDisabled}
              onChange={(event) => setMaintenanceOdometer(event.target.value)} />
            <Input label="Maintenance cost (RWF)" id="maintenance-cost" type="number" min={0} max={9999999999.99} step="0.01" value={maintenanceCost} disabled={formDisabled}
              onChange={(event) => setMaintenanceCost(event.target.value)} hint="Optional; defaults to zero." />
            <Textarea fieldClassName="fmr-maintenance__description" label="Description" id="maintenance-description" required value={maintenanceDescription} disabled={formDisabled}
              onChange={(event) => setMaintenanceDescription(event.target.value)} />
            <Button icon="maintenance" type="submit" disabled={formDisabled} loading={maintenanceSaving === "start"} loadingLabel="Starting maintenance…">Start maintenance</Button>
          </form>
        </Card>
      )}
      <Card className="fmr-maintenance__history">
        <div className="fmr-maintenance__section-heading"><span className="fmr-maintenance__icon"><Icon name="clock" /></span><h3>Maintenance history</h3></div>
        {!vehicle && <EmptyState title="Select a vehicle" description="Choose a vehicle to view its maintenance history." />}
        {maintenanceLoading && <Alert variant="info">Loading maintenance history…</Alert>}
        {maintenanceHistoryError && <><Alert variant="error">{maintenanceHistoryError}</Alert><Button icon="refresh" variant="secondary" disabled={busy} onClick={() => handleLoadMaintenanceHistory(maintenanceVehicleId, true)}>Retry history</Button></>}
        {vehicle && maintenanceHistoryReady && !maintenanceLoading && maintenanceRecords.length === 0 && <EmptyState title="No maintenance records" description="Service and repair records will appear here." />}
        {maintenanceHistoryReady && maintenanceRecords.length > 0 && (
          <div className="fmr-maintenance__records">
            {maintenanceRecords.map((record) => {
              const tone = record.status === "in progress" ? "warning" : record.status === "completed" ? "success" : "neutral";
              return (
                <article className="fmr-maintenance__record" key={record.maintenance_id}>
                  <div className="fmr-maintenance__record-header"><span className="fmr-maintenance__icon"><Icon name="maintenance" /></span><h4>{record.maintenance_type}</h4></div>
                  <div className="fmr-maintenance__record-status"><StatusBadge variant={record.status === "completed" && !record.ready_confirmed_at ? "warning" : tone}>{record.status === "completed" && !record.ready_confirmed_at ? "Awaiting readiness" : record.status === "completed" ? "Completed" : record.status === "in progress" ? "In progress" : "Unknown"}</StatusBadge></div>
                  <p className="fmr-maintenance__record-description">{record.description}</p>
                  <dl className="fmr-maintenance__record-details">
                    <div><dt>Date</dt><dd>{dateText(record.maintenance_date)}</dd></div>
                    <div><dt>Odometer</dt><dd>{record.odometer_reading} km</dd></div>
                    <div><dt>Cost</dt><dd>{record.cost != null && record.cost !== "" && Number.isFinite(Number(record.cost)) ? Number(record.cost).toLocaleString("en-RW", { maximumFractionDigits: 2 }) + " RWF" : "Not recorded"}</dd></div>
                    <div><dt>Completed</dt><dd>{dateText(record.completed_at)}</dd></div>
                    <div><dt>Readiness confirmed</dt><dd>{dateText(record.ready_confirmed_at)}</dd></div>
                  </dl>
                  {actions.completeId === record.maintenance_id && <Button icon="check" disabled={busy || maintenanceLoading} loading={maintenanceSaving === "complete"} loadingLabel="Completing…" onClick={() => handleCompleteMaintenance(record)}>Complete maintenance</Button>}
                  {actions.readyId === record.maintenance_id && <Button icon="shield" variant="success" disabled={busy || maintenanceLoading} loading={maintenanceSaving === "ready"} loadingLabel="Confirming…" onClick={() => handleConfirmVehicleReady(record)}>Confirm vehicle ready</Button>}
                </article>
              );
            })}
          </div>
        )}
      </Card>
    </section>
  );
}

import Dialog from "../../../shared/components/Dialog.jsx";
import Button from "../../../shared/components/Button.jsx";
import Select from "../../../shared/components/Select.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import { describeVehicleStatus } from "./vehicle-status.js";
import "./vehicle-dialogs.css";

export default function VehicleDialogs({
  vehicleDetails, selectedVehicle, employees = [], selectedEmployee = "",
  assignmentMessage, assignmentSuccess, assignmentSaving,
  driversLoading, driversLoaded, unassignMessage, unassigningVehicleId = null,
  onClose, onRetryDrivers, onAssign, onSubmitAssignment, onUnassign, onSelectDriver,
}) {
  const assigning = Boolean(selectedVehicle);
  const busy = Boolean(assignmentSaving || unassigningVehicleId !== null);
  const vehicle = assigning ? selectedVehicle : vehicleDetails;
  const status = describeVehicleStatus(vehicle.status);
  const driverName = [vehicle.firstname, vehicle.lastname].filter(Boolean).join(" ");
  const unassigned = unassignMessage === "Driver unassigned successfully.";
  const unassignUncertain = Boolean(unassignMessage && !unassigned);
  return (
    <Dialog title={assigning ? "Assign driver" : "Vehicle details"} busy={busy} onClose={onClose}>
      <p className="fmr-vehicle-dialog__subtitle">{vehicle.plate_number}</p>
      {assigning ? (
        assignmentSuccess ? (
          <>
            <Alert variant="success" title="Assignment completed">The driver has been assigned successfully.</Alert>
            <Button onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            {driversLoading && <Alert variant="info">Loading approved drivers…</Alert>}
            {!driversLoading && driversLoaded && employees.length === 0 && (
              <EmptyState title="No approved drivers found" description="Ask your administrator to approve a driver before assigning this vehicle." />
            )}
            <form className="fmr-vehicle-dialog__form" onSubmit={onSubmitAssignment}>
              <Select label="Approved driver" id="assignment-employee" required value={selectedEmployee}
                disabled={!driversLoaded || driversLoading || busy || employees.length === 0}
                onChange={(event) => onSelectDriver(event.target.value)}>
                <option value="">Select driver</option>
                {employees.map((employee) => (
                  <option key={employee.employee_id} value={employee.employee_id}>
                    {employee.firstname} {employee.lastname} ({employee.employee_id})
                  </option>
                ))}
              </Select>
              <Alert variant="error">{assignmentMessage}</Alert>
              <div className="fmr-vehicle-dialog__actions">
                <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
                {!driversLoaded && !driversLoading && !busy && employees.length === 0 && (
                  <Button variant="outline" onClick={onRetryDrivers}>Retry loading drivers</Button>
                )}
                <Button type="submit" loading={assignmentSaving} loadingLabel="Assigning…"
                  disabled={!driversLoaded || driversLoading || !selectedEmployee}>Assign driver</Button>
              </div>
            </form>
          </>
        )
      ) : (
        <>
          <dl className="fmr-vehicle-dialog__grid">
            {[
              ["Plate number", vehicle.plate_number],
              ["Make", vehicle.make],
              ["Model", vehicle.model],
              ["Year", vehicle.year],
              ["Odometer (km)", vehicle.current_odometer],
              ["Status", <StatusBadge variant={status.variant}>{status.label}</StatusBadge>],
              ["Assigned driver", vehicle.assigned_driver_id ? driverName || "Assigned driver (name unavailable)" : "Unassigned"],
            ].map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value ?? "Not available"}</dd></div>
            ))}
          </dl>
          <Alert variant="success">{unassigned ? unassignMessage : ""}</Alert>
          <Alert variant="error">{unassignUncertain ? unassignMessage : ""}</Alert>
          <div className="fmr-vehicle-dialog__actions">
            {!vehicle.assigned_driver_id && vehicle.status === "available" && (
              <Button onClick={onAssign}>Assign driver</Button>
            )}
            {vehicle.assigned_driver_id && vehicle.status === "in use" && (
              <Button variant="danger" disabled={busy || unassignUncertain}
                loading={unassigningVehicleId === vehicle.vehicle_id}
                loadingLabel="Unassigning…" onClick={() => onUnassign(vehicle)}>Unassign driver</Button>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
}

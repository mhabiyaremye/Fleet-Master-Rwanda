import Dialog from "../../../shared/components/Dialog.jsx";
import Button from "../../../shared/components/Button.jsx";
import Select from "../../../shared/components/Select.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import "./vehicle-dialogs.css";

export default function VehicleDialogs({
  selectedVehicle, employees = [], selectedEmployee = "",
  assignmentMessage, assignmentSuccess, assignmentSaving,
  driversLoading, driversLoaded,
  onClose, onRetryDrivers, onSubmitAssignment, onSelectDriver,
}) {
  const busy = Boolean(assignmentSaving);
  return <Dialog title="Assign driver" busy={busy} onClose={onClose}>
    <p className="fmr-vehicle-dialog__subtitle">{selectedVehicle.plate_number}</p>
    {assignmentSuccess ? (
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
        )}
  </Dialog>;
}

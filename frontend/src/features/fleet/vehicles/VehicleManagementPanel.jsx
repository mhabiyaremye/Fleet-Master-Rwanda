import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import Button from "../../../shared/components/Button.jsx";
import { describeVehicleStatus } from "./vehicle-status.js";
import VehicleDialogs from "./VehicleDialogs.jsx";

export default function VehicleManagementPanel({
  assignmentMessage,
  assignmentSuccess,
  assignmentSaving,
  driversLoading,
  driversLoaded,
  onRetryDrivers,
  onCloseDialog,
  availableVehicles,
  employees,
  filteredVehicles,
  handleAssignFromDetails,
  handleSubmitAssignment,
  handleUnassignVehicle,
  handleViewVehicle,
  selectedEmployee,
  selectedVehicle,
  setAssignmentMessage,
  setSelectedEmployee,
  setVehicleSearch,
  setVehicleStatusFilter,
  unassignMessage,
  unassigningVehicleId,
  vehicleDetails,
  vehicleSearch,
  vehicleStatusFilter,
  vehicles,
  vehiclesInmaintenance,
  vehiclesInuse,
  vehiclesOutofService,
}) {
  return (
    <section className="vehicle-list" aria-label="Fleet vehicles">
      <h2 className="fmr-vehicle-list-heading">Vehicles</h2>
      {/* VEHICLE SEARCH AND STATUS FILTERS */}
      <div className="vehicle-list-toolbar">
        <div className="vehicle-search-wrapper">
          <input
            type="search"
            className="vehicle-search-input"
            placeholder="Search by plate number, make, model or driver..."
            value={vehicleSearch}
            onChange={function (event) {
              setVehicleSearch(event.target.value);
            }}
            aria-label="Search vehicles"
          />

          {vehicleSearch && (
            <button
              type="button"
              className="vehicle-search-clear"
              onClick={function () {
                setVehicleSearch("");
              }}
              aria-label="Clear vehicle search"
            >
              Clear
            </button>
          )}
        </div>

        <div className="vehicle-status-filters">
          <button
            type="button"
            className={
              vehicleStatusFilter === "all"
                ? "vehicle-filter-button active"
                : "vehicle-filter-button"
            }
            aria-pressed={vehicleStatusFilter === "all"}
            onClick={function () {
              setVehicleStatusFilter("all");
            }}
          >
            All ({vehicles.length})
          </button>

          <button
            type="button"
            className={
              vehicleStatusFilter === "available"
                ? "vehicle-filter-button active"
                : "vehicle-filter-button"
            }
            aria-pressed={vehicleStatusFilter === "available"}
            onClick={function () {
              setVehicleStatusFilter("available");
            }}
          >
            Available ({availableVehicles})
          </button>

          <button
            type="button"
            className={
              vehicleStatusFilter === "in use"
                ? "vehicle-filter-button active"
                : "vehicle-filter-button"
            }
            aria-pressed={vehicleStatusFilter === "in use"}
            onClick={function () {
              setVehicleStatusFilter("in use");
            }}
          >
            In Use ({vehiclesInuse})
          </button>

          <button
            type="button"
            className={
              vehicleStatusFilter === "maintenance"
                ? "vehicle-filter-button active"
                : "vehicle-filter-button"
            }
            aria-pressed={vehicleStatusFilter === "maintenance"}
            onClick={function () {
              setVehicleStatusFilter("maintenance");
            }}
          >
            Maintenance ({vehiclesInmaintenance})
          </button>

          <button
            type="button"
            className={
              vehicleStatusFilter === "out of service"
                ? "vehicle-filter-button active"
                : "vehicle-filter-button"
            }
            aria-pressed={vehicleStatusFilter === "out of service"}
            onClick={function () {
              setVehicleStatusFilter("out of service");
            }}
          >
            Out of Service ({vehiclesOutofService})
          </button>
        </div>

        <p className="vehicle-search-results" role="status">
          Showing {filteredVehicles.length} of {vehicles.length}{" "}
          vehicles
        </p>
      </div>
      {/* Keep the list concise; full vehicle information lives in View Details. */}
      <div className="vehicle-header" aria-hidden="true">
        <p>Vehicle</p>
        <p>Details</p>
      </div>

      <div className="vehicle-records" role="list">
        {filteredVehicles.map(function (vehicle) {
          const status = describeVehicleStatus(vehicle.status);
          return (
            <div
              className="vehicle-row"
              role="listitem"
              key={vehicle.vehicle_id}
            >
              <div className="vehicle-identity">
                <strong>{vehicle.plate_number}</strong>

                <StatusBadge variant={status.variant}>{status.label}</StatusBadge>
              </div>

              <p className="vehicle-details-trigger">
                <button
                  type="button"
                  onClick={function () {
                    handleViewVehicle(vehicle);
                  }}
                  aria-label={`View details for ${vehicle.plate_number}`}
                >
                  View Details
                </button>
              </p>
            </div>
          );
        })}
      </div>
      {filteredVehicles.length === 0 && (
        <EmptyState
          title={vehicles.length === 0 ? "No vehicles registered" : "No matching vehicles"}
          description={vehicles.length === 0
            ? "Use Add Vehicle to register your first vehicle."
            : "Try another search term or adjust your status filter."}
          action={vehicles.length > 0 ? (
            <Button variant="secondary" onClick={() => {
              setVehicleSearch("");
              setVehicleStatusFilter("all");
            }}>Clear search and filters</Button>
          ) : undefined}
        />
      )}

      {(vehicleDetails || selectedVehicle) && (
        <VehicleDialogs
          vehicleDetails={vehicleDetails}
          selectedVehicle={selectedVehicle}
          employees={employees}
          selectedEmployee={selectedEmployee}
          assignmentMessage={assignmentMessage}
          assignmentSuccess={assignmentSuccess}
          assignmentSaving={assignmentSaving}
          driversLoading={driversLoading}
          driversLoaded={driversLoaded}
          unassignMessage={unassignMessage}
          unassigningVehicleId={unassigningVehicleId}
          onClose={onCloseDialog}
          onRetryDrivers={onRetryDrivers}
          onAssign={handleAssignFromDetails}
          onSubmitAssignment={handleSubmitAssignment}
          onUnassign={handleUnassignVehicle}
          onSelectDriver={(value) => { setSelectedEmployee(value); setAssignmentMessage(""); }}
        />
      )}
    </section>
  );
}

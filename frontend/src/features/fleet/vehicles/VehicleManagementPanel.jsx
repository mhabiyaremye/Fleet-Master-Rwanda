import Icon from "../../../shared/components/Icon.jsx";
import VehicleCard from "./VehicleCard.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import Button from "../../../shared/components/Button.jsx";
import VehicleDialogs from "./VehicleDialogs.jsx";
import { hasKnownFleetStatus } from "./fleet-selectors.js";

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
      <header className="fmr-vehicle-list-header"><h2 className="fmr-vehicle-list-heading">Vehicles</h2><p>Browse registered vehicles and manage their assignments.</p></header>
      {/* VEHICLE SEARCH AND STATUS FILTERS */}
      <div className="vehicle-list-toolbar">
        <div className="vehicle-search-wrapper">
          <Icon name="search" />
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
          <button type="button" className={vehicleStatusFilter === "unknown" ? "vehicle-filter-button active" : "vehicle-filter-button"}
            aria-pressed={vehicleStatusFilter === "unknown"} onClick={() => setVehicleStatusFilter("unknown")}>
            Unknown status ({vehicles.filter(vehicle => !hasKnownFleetStatus(vehicle)).length})
          </button>
        </div>

        <p className="vehicle-search-results" role="status">
          Showing {filteredVehicles.length} of {vehicles.length}{" "}
          vehicles
        </p>
      </div>
      <div className="vehicle-records" role="list">
        {filteredVehicles.map(vehicle => <VehicleCard key={vehicle.vehicle_id} vehicle={vehicle} onView={handleViewVehicle} />)}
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

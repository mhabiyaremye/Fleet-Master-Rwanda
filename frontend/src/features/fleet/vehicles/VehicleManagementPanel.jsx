import { useId, useMemo, useState } from "react";
import VehicleProfile from "./VehicleProfile.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import DataTable from "../../../shared/components/DataTable.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import {describeVehicleStatus} from "./vehicle-status.js";
const clean=value=>typeof value==="string"?value.trim():"";
const numberFormat=new Intl.NumberFormat("en-RW");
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
  onCloseAssignment,
  onOpenDriver,
  onLoadMaintenance,
  onManageMaintenance,
  maintenanceVehicleId,
  maintenanceRecords,
  maintenanceLoading,
  maintenanceHistoryReady,
  maintenanceHistoryError,
  busy,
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
  const sortId=useId();
  const [sort,setSort]=useState("source");
  const sortedVehicles=useMemo(()=>{
    if(sort==="source") return filteredVehicles;
    const copy=[...filteredVehicles];
    if(sort==="plate") return copy.sort((a,b)=>String(a.plate_number??"").localeCompare(String(b.plate_number??""),"en-RW"));
    return copy.sort((a,b)=>(Number.isSafeInteger(b.current_odometer)?b.current_odometer:-1)-(Number.isSafeInteger(a.current_odometer)?a.current_odometer:-1));
  },[filteredVehicles,sort]);
  const assignmentDialog=selectedVehicle && <VehicleDialogs
    selectedVehicle={selectedVehicle} employees={employees} selectedEmployee={selectedEmployee}
    assignmentMessage={assignmentMessage} assignmentSuccess={assignmentSuccess} assignmentSaving={assignmentSaving}
    driversLoading={driversLoading} driversLoaded={driversLoaded} onClose={onCloseAssignment ?? onCloseDialog}
    onRetryDrivers={onRetryDrivers} onSubmitAssignment={handleSubmitAssignment}
    onSelectDriver={value=>{setSelectedEmployee(value);setAssignmentMessage("");}} />;
  if(vehicleDetails) {
    const scoped=String(vehicleDetails.vehicle_id)===String(maintenanceVehicleId);
    return <>
      <VehicleProfile key={vehicleDetails.vehicle_id} vehicle={vehicleDetails} onBack={onCloseDialog}
        onOpenDriver={onOpenDriver} onAssign={handleAssignFromDetails} onUnassign={handleUnassignVehicle} unassignMessage={unassignMessage}
        unassigningVehicleId={unassigningVehicleId} busy={busy}
        onLoadMaintenance={onLoadMaintenance} onManageMaintenance={onManageMaintenance}
        maintenanceRecords={scoped ? maintenanceRecords : []} maintenanceLoading={scoped && maintenanceLoading}
        maintenanceHistoryReady={scoped && maintenanceHistoryReady} maintenanceHistoryError={scoped ? maintenanceHistoryError : ""}/>
      {assignmentDialog}
    </>;
  }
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

        <div className="fmr-vehicle-profile__sort"><label htmlFor={sortId}>Sort vehicles</label><select id={sortId} value={sort} onChange={event=>setSort(event.target.value)}>
          <option value="source">Default order</option><option value="plate">Registration number</option><option value="odometer">Highest odometer</option>
        </select></div>
        <p className="vehicle-search-results" role="status">
          Showing {filteredVehicles.length} of {vehicles.length}{" "}
          vehicles
        </p>
      </div>
      {sortedVehicles.length>0&&<DataTable layout="records" key={JSON.stringify([vehicleSearch,vehicleStatusFilter,sort])} label="Vehicle directory" rows={sortedVehicles} rowKey={vehicle=>vehicle.vehicle_id} columns={[
        {id:"plate",label:"Registration",render:v=><strong>{clean(v.plate_number)||"Not recorded"}</strong>},
        {id:"model",label:"Make and model",render:v=>[clean(v.make),clean(v.model)].filter(Boolean).join(" ")||"Not available"},
        {id:"year",label:"Year",render:v=>Number.isSafeInteger(v.year)?v.year:"Not available"},
        {id:"odometer",label:"Odometer",render:v=>Number.isSafeInteger(v.current_odometer)&&v.current_odometer>=0?numberFormat.format(v.current_odometer)+" km":"Not available"},
        {id:"status",label:"Status",render:v=>{const s=describeVehicleStatus(v.status);return <StatusBadge variant={s.variant}>{s.label}</StatusBadge>;}},
        {id:"driver",label:"Assigned driver",render:v=>v.assigned_driver_id?[clean(v.firstname),clean(v.lastname)].filter(Boolean).join(" ")||"Name not available":"Unassigned"},
        {id:"action",label:"Actions",render:v=><Button variant="secondary" size="sm" icon="details" disabled={busy} aria-label={"View details for "+(clean(v.plate_number)||"Registration not recorded")} onClick={()=>handleViewVehicle(v)}>View Details</Button>},
      ]}/>} 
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

      {assignmentDialog}
    </section>
  );
}

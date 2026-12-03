import { apiFetch } from "../../services/api.js";
import DashboardLayout from "../../shared/layouts/DashboardLayout.jsx";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { countFleetStatuses, filterFleetVehicles } from "./vehicles/fleet-selectors.js";
import "./fleet-manager.css";
import FleetNavigation from "./components/FleetNavigation.jsx";
import { fleetSectionLabel } from "./components/fleet-navigation.js";
import FleetOverview from "./components/FleetOverview.jsx";
import VehicleRegistration from "./vehicles/VehicleRegistration.jsx";
import { validateVehicleRegistration, readVehicleCreationResponse } from "./vehicles/vehicle-registration.js";
import MaintenancePanel from "./maintenance/MaintenancePanel.jsx";
import { validateMaintenanceStart, readMaintenanceHistory, readMaintenanceMutation, maintenanceActions } from "./maintenance/maintenance-workflow.js";
import FuelPlanningPanel from "./fuel-planning/FuelPlanningPanel.jsx";
import { buildFuelPlan, readFuelDrafts, readSavedFuelDraft } from "./fuel-planning/fuel-plan.js";
import VehicleManagementPanel from "./vehicles/VehicleManagementPanel.jsx";
import DriverWorkspace from "./drivers/DriverWorkspace.jsx";
import TripWorkspace from "./trips/TripWorkspace.jsx";
import DocumentWorkspace from "./documents/DocumentWorkspace.jsx";
import CommunicationWorkspace from "./communications/CommunicationWorkspace.jsx";
import FinancialWorkspace from "./finance/FinancialWorkspace.jsx";
import { readAssignmentResponse, readApprovedDrivers } from "./vehicles/assignment-response.js";
import FleetLoadState from "./components/FleetLoadState.jsx";
import { readVehicleListResponse } from "./vehicles/vehicle-list-response.js";

function FleetManager() {
  // Vehicle form state
  const [plateNumber, setPlateNumber] = useState("");
  const [make, setMake] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState("");
  const [currentOdometer, setCurrentOdometer] = useState("");

  // Vehicle records and dashboard navigation
  const [vehicles, setVehicles] = useState([]);
  const [navigationState,setNavigationState]=useState({view:"overview",financialVehicleId:""});
  const {view:fleetView,financialVehicleId}=navigationState;
  const [selectedDriverId, setSelectedDriverId] = useState(null);
  const [vehicleSaving, setVehicleSaving] = useState(false);
  const [vehicleSaveError, setVehicleSaveError] = useState("");
  const [vehicleSaveSuccess, setVehicleSaveSuccess] = useState("");
  const vehicleSaveInFlight = useRef(false);
  const [vehicleLoadState, setVehicleLoadState] = useState("loading");
  const [vehicleLoadMessage, setVehicleLoadMessage] = useState("");
  const [vehicleLoadAttempt, setVehicleLoadAttempt] = useState(0);

  function retryVehicleLoad() {
    if (vehicleSaveInFlight.current || assignmentInFlight.current || unassignmentInFlight.current ||
        maintenanceInFlight.current || fuelSaveInFlight.current) return;
    invalidateFleetDetails();
    setVehicleLoadState("loading");
    setVehicleLoadMessage("");
    setVehicleLoadAttempt((attempt) => attempt + 1);
  }
  // Vehicle search and filtering
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [vehicleStatusFilter, setVehicleStatusFilter] = useState("all");

  // Vehicle assignment state
  const [selectedVehicle, setSelectedVehicle] = useState("");
  const [employees, setEmployees] = useState([]);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [assignmentSuccess, setAssignmentSuccess] = useState(false);
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const [driversLoading, setDriversLoading] = useState(false);
  const [driversLoaded, setDriversLoaded] = useState(false);
  const [assignmentSaving, setAssignmentSaving] = useState(false);
  const assignmentInFlight = useRef(false);
  const driverLoadVersion = useRef(0);
  const unassignmentInFlight = useRef(false);
  const [unassigningVehicleId, setUnassigningVehicleId] = useState(null);
  const [unassignMessage, setUnassignMessage] = useState("");

  // Vehicle details dialog state
  const [vehicleDetails, setVehicleDetails] = useState(null);

  // Maintenance state
  const [maintenanceVehicleId, setMaintenanceVehicleId] = useState("");
  const [maintenanceRecords, setMaintenanceRecords] = useState([]);
  const [maintenanceMessage, setMaintenanceMessage] = useState("");
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [maintenanceHistoryReady, setMaintenanceHistoryReady] = useState(false);
  const [maintenanceHistoryError, setMaintenanceHistoryError] = useState("");
  const [maintenanceSuccess, setMaintenanceSuccess] = useState("");
  const [maintenanceSaving, setMaintenanceSaving] = useState("");
  const maintenanceInFlight = useRef(false);
  const maintenanceHistoryVersion = useRef(0);

  const [maintenanceType, setMaintenanceType] = useState("");
  const [maintenanceDescription, setMaintenanceDescription] = useState("");
  const [maintenanceDate, setMaintenanceDate] = useState("");
  const [maintenanceOdometer, setMaintenanceOdometer] = useState("");
  const [maintenanceCost, setMaintenanceCost] = useState("");

  // Fuel budget draft
  const [fuelBudgetMonth, setFuelBudgetMonth] = useState(function () {
    const now = new Date();

    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      "0",
    )}`;
  });

  const [fuelJustification, setFuelJustification] = useState("");
  const [fuelEntries, setFuelEntries] = useState({});
  const [fuelIncluded, setFuelIncluded] = useState({});
  const [fuelMessage, setFuelMessage] = useState("");
  const [fuelSuccess, setFuelSuccess] = useState("");
  const [fuelNeedsReview, setFuelNeedsReview] = useState(false);
  const fuelSaveInFlight = useRef(false);
  const fuelDraftLoadVersion = useRef(0);
  const [fuelEnergyTypes, setFuelEnergyTypes] = useState({});
  const [fuelSaving, setFuelSaving] = useState(false);

  // Saved fuel budget drafts
  const [savedFuelDrafts, setSavedFuelDrafts] = useState([]);
  const [fuelDraftsLoading, setFuelDraftsLoading] = useState(false);
  const [fuelDraftsReady, setFuelDraftsReady] = useState(false);
  const [fuelDraftsMessage, setFuelDraftsMessage] = useState("");
  const [selectedFuelDraft, setSelectedFuelDraft] = useState(null);

  // =========================================================
  // FUEL PLANNING FUNCTIONS
  // =========================================================

  const fuelPlan = useMemo(
    () => fleetView === "fuel-planning"
      ? buildFuelPlan(vehicles, fuelEntries, fuelEnergyTypes, fuelIncluded)
      : null,
    [fleetView, vehicles, fuelEntries, fuelEnergyTypes, fuelIncluded],
  );

  function handleFuelEntryChange(vehicleId, field, value) {
    setFuelEntries((current) => ({ ...current, [vehicleId]: { ...current[vehicleId], [field]: value } }));
    setFuelMessage("");
    setFuelSuccess("");
  }

  const loadFuelDrafts = useCallback(async function () {
    const version = ++fuelDraftLoadVersion.current;
    setFuelDraftsLoading(true);
    setFuelDraftsReady(false);
    setFuelDraftsMessage("");
    setSelectedFuelDraft(null);
    try {
      const token = sessionStorage.getItem("token");
      if (!token) throw new Error("Session unavailable");
      const response = await apiFetch("/fuel-planning", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      const proposals = await readFuelDrafts(response);
      if (version !== fuelDraftLoadVersion.current) return;
      setSavedFuelDrafts(proposals);
      setFuelDraftsReady(true);
    } catch {
      if (version === fuelDraftLoadVersion.current) {
        setSavedFuelDrafts([]);
        setFuelDraftsMessage("Unable to load saved fuel drafts. Retry or sign in again.");
      }
    } finally {
      if (version === fuelDraftLoadVersion.current) setFuelDraftsLoading(false);
    }
  }, [setSelectedFuelDraft]);

  async function handleSaveFuelDraft(event) {
    event.preventDefault();
    if (fuelSaveInFlight.current || fuelNeedsReview) return;
    setFuelMessage("");
    setFuelSuccess("");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fuelBudgetMonth) || fuelBudgetMonth.startsWith("0000") || !fuelJustification.trim()) {
      setFuelMessage("Select a valid budget month and enter an operational justification.");
      return;
    }
    if (!fuelPlan?.valid || fuelPlan.includedCount === 0) {
      setFuelMessage("Include at least one vehicle and correct invalid quantities or prices.");
      return;
    }
    fuelSaveInFlight.current = true;
    setFuelSaving(true);
    try {
      const token = sessionStorage.getItem("token");
      if (!token) {
        setFuelMessage("Your session has expired. Please sign in again.");
        return;
      }
      const response = await apiFetch("/fuel-planning", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ budget_month: fuelBudgetMonth, justification: fuelJustification.trim(), items: fuelPlan.items }),
        signal: AbortSignal.timeout(20000),
      });
      const proposal = await readSavedFuelDraft(response);
      setFuelSuccess(`Draft saved successfully. Proposal #${proposal.proposal_id}.`);
      await loadFuelDrafts();
    } catch {
      setFuelNeedsReview(true);
      setFuelMessage("Unable to confirm the save. Refresh saved drafts and inspect the records before attempting another save.");
      setFuelDraftsReady(false);
    } finally {
      fuelSaveInFlight.current = false;
      setFuelSaving(false);
    }
  }

  function handleSelectFuelDraft(draft) {
    setSelectedFuelDraft(draft);
  }

  // =========================================================
  // INITIAL DATA LOADING
  // =========================================================

  useEffect(function () {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 15000);

    async function loadVehicles() {
      try {
        const token = sessionStorage.getItem("token");
        if (!token) {
          if (active) {
            setVehicleLoadMessage("Your session has expired. Please sign in again.");
            setVehicleLoadState("error");
          }
          return;
        }
        const response = await apiFetch("/vehicles", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const result = await readVehicleListResponse(response);
        if (!active) return;
        if (!result.ok) {
          setVehicleLoadMessage(result.message);
          setVehicleLoadState("error");
          return;
        }
        setVehicles(result.vehicles);
        setVehicleLoadMessage("");
        setVehicleLoadState("ready");
      } catch {
        if (active) {
          setVehicleLoadMessage("Unable to load vehicles. Please try again.");
          setVehicleLoadState("error");
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    loadVehicles();
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [vehicleLoadAttempt]);
  // Automatically dismiss successful unassignment messages
  useEffect(() => {
    if (unassignMessage !== "Driver unassigned successfully.") {
      return;
    }

    const timer = setTimeout(() => {
      setUnassignMessage("");
    }, 4000);

    return () => clearTimeout(timer);
  }, [unassignMessage]);

  useEffect(() => {
    if (vehicleLoadState !== "ready" || !["fuel-planning","financial-requests"].includes(fleetView)) return;

    // Defer the request so its initial state updates run outside the effect.
    // Cleanup cancels a queued request and invalidates responses after leaving.
    const timer = setTimeout(() => { void loadFuelDrafts(); }, 0);
    return () => {
      clearTimeout(timer);
      fuelDraftLoadVersion.current += 1;
    };
  }, [fleetView, loadFuelDrafts, vehicleLoadState]);

  // =========================================================
  // VEHICLE STATUS COUNTS
  // =========================================================

  const { availableVehicles, vehiclesInuse, vehiclesOutofService, vehiclesInmaintenance } =
    useMemo(() => countFleetStatuses(vehicles), [vehicles]);

  const filteredVehicles = useMemo(
    () => fleetView === "vehicles"
      ? filterFleetVehicles(vehicles, vehicleSearch, vehicleStatusFilter)
      : [],
    [fleetView, vehicles, vehicleSearch, vehicleStatusFilter],
  );

  // =========================================================
  // VEHICLE CREATION
  // =========================================================

  async function handleAddVehicle(event) {
    event.preventDefault();
    if (vehicleSaveInFlight.current) return;
    setVehicleSaveError("");
    setVehicleSaveSuccess("");

    const validation = validateVehicleRegistration({
      plateNumber, make, model, year, currentOdometer,
    });
    if (!validation.ok) {
      setVehicleSaveError(validation.message);
      return;
    }

    vehicleSaveInFlight.current = true;
    setVehicleSaving(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const token = sessionStorage.getItem("token");
      if (!token) {
        setVehicleSaveError("Your session has expired. Please sign in again.");
        return;
      }
      const response = await apiFetch("/vehicles", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
        body: JSON.stringify(validation.payload),
      });
      const result = await readVehicleCreationResponse(response);
      if (!result.ok) {
        if (result.requiresRefresh) requireFleetReconciliation(result.message);
        else setVehicleSaveError(result.message);
        return;
      }

      setVehicles((current) => current.some((vehicle) => vehicle.vehicle_id === result.vehicle.vehicle_id)
        ? current
        : [...current, result.vehicle]);
      setVehicleSaveSuccess("Vehicle registered successfully.");
      setPlateNumber("");
      setMake("");
      setModel("");
      setYear("");
      setCurrentOdometer("");
    } catch {
      requireFleetReconciliation("Unable to confirm registration. Reload fleet records and inspect the vehicle list before trying again.");
    } finally {
      clearTimeout(timeout);
      vehicleSaveInFlight.current = false;
      setVehicleSaving(false);
    }
  }

  // =========================================================
  // VEHICLE DETAILS AND ASSIGNMENT
  // =========================================================

  // Invalidate dependent views before replacing the authoritative fleet snapshot.
  function invalidateFleetDetails() {
    setSelectedDriverId(null);
    driverLoadVersion.current += 1;
    maintenanceHistoryVersion.current += 1;
    setVehicleDetails(null);
    setSelectedVehicle("");
    setSelectedEmployee("");
    setEmployees([]);
    setDriversLoaded(false);
    setDriversLoading(false);
    setAssignmentMessage("");
    setAssignmentSuccess(false);
    setUnassignMessage("");
    setMaintenanceVehicleId("");
    setMaintenanceRecords([]);
    setMaintenanceHistoryReady(false);
    setMaintenanceHistoryError("");
    setMaintenanceLoading(false);
    setMaintenanceMessage("");
    setMaintenanceSuccess("");
  }

  function requireFleetReconciliation(message) {
    invalidateFleetDetails();
    setVehicles([]);
    setVehicleLoadMessage(message);
    setVehicleLoadState("error");
  }

  function handleViewVehicle(vehicle) {
    setUnassignMessage("");
    setVehicleDetails(vehicle);
  }

  function closeVehicleDialog() {
    if (assignmentInFlight.current || unassignmentInFlight.current) return;
    driverLoadVersion.current += 1;
    setVehicleDetails(null);
    setSelectedVehicle("");
    setSelectedEmployee("");
    setEmployees([]);
    setDriversLoaded(false);
    setDriversLoading(false);
    setAssignmentMessage("");
    setAssignmentSuccess(false);
    setUnassignMessage("");
  }

  function closeAssignmentDialog() {
    if (assignmentInFlight.current || unassignmentInFlight.current) return;
    driverLoadVersion.current += 1;
    setSelectedVehicle("");
    setSelectedEmployee("");
    setEmployees([]);
    setDriversLoaded(false);
    setDriversLoading(false);
    setAssignmentMessage("");
    setAssignmentSuccess(false);
  }

  async function loadApprovedDrivers() {
    const version = ++driverLoadVersion.current;
    setEmployees([]);
    setSelectedEmployee("");
    setDriversLoaded(false);
    setDriversLoading(true);
    setAssignmentMessage("");
    try {
      const token = sessionStorage.getItem("token");
      if (!token) throw new Error("Session unavailable");
      const response = await apiFetch("/vehicles/approved-employees", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      const drivers = await readApprovedDrivers(response);
      if (version !== driverLoadVersion.current) return;
      setEmployees(drivers);
      setDriversLoaded(true);
    } catch {
      if (version === driverLoadVersion.current) {
        setAssignmentMessage("Unable to load approved drivers. Please retry or sign in again.");
      }
    } finally {
      if (version === driverLoadVersion.current) setDriversLoading(false);
    }
  }

  function handleAssignFromDetails() {
    if (!vehicleDetails || vehicleDetails.status !== "available" || vehicleDetails.assigned_driver_id || assignmentInFlight.current) return;
    setAssignmentSuccess(false);
    setSelectedVehicle(vehicleDetails);
    loadApprovedDrivers();
  }

  async function handleSubmitAssignment(event) {
    event.preventDefault();
    if (assignmentInFlight.current || driversLoading || !driversLoaded || assignmentSuccess) return;
    if (!selectedVehicle || !employees.some((employee) => employee.employee_id === selectedEmployee)) {
      setAssignmentMessage("Select an approved driver.");
      return;
    }
    assignmentInFlight.current = true;
    setAssignmentSaving(true);
    setAssignmentMessage("");
    try {
      const token = sessionStorage.getItem("token");
      if (!token) {
        setAssignmentMessage("Your session has expired. Please sign in again.");
        return;
      }
      const response = await apiFetch(`/vehicles/${selectedVehicle.vehicle_id}/assign`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ employee_id: selectedEmployee }),
        signal: AbortSignal.timeout(20000),
      });
      const updatedVehicle = await readAssignmentResponse(response, selectedVehicle.vehicle_id, selectedEmployee);
      const driver = employees.find((employee) => employee.employee_id === selectedEmployee);
      setVehicles((current) => current.map((vehicle) =>
        vehicle.vehicle_id === updatedVehicle.vehicle_id
          ? { ...vehicle, ...updatedVehicle, firstname: driver?.firstname ?? null, lastname: driver?.lastname ?? null }
          : vehicle));
      setVehicleDetails(current => current?.vehicle_id === updatedVehicle.vehicle_id ? { ...current, ...updatedVehicle, firstname: driver?.firstname ?? null, lastname: driver?.lastname ?? null } : current);
      setAssignmentSuccess(true);
    } catch {
      requireFleetReconciliation("Unable to confirm assignment. Reload fleet records and inspect the vehicle's driver before trying again.");
    } finally {
      assignmentInFlight.current = false;
      setAssignmentSaving(false);
    }
  }

  async function handleUnassignVehicle(vehicle) {
    if (unassignmentInFlight.current || !vehicle?.assigned_driver_id || vehicle.status !== "in use") return;
    unassignmentInFlight.current = true;
    setUnassignMessage("");
    setUnassigningVehicleId(vehicle.vehicle_id);
    try {
      const token = sessionStorage.getItem("token");
      if (!token) {
        setUnassignMessage("Your session has expired. Please sign in again.");
        return;
      }
      const response = await apiFetch(`/vehicles/${vehicle.vehicle_id}/unassign`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      });
      const result = await readAssignmentResponse(response, vehicle.vehicle_id, null);
      const updatedVehicle = { ...vehicle, ...result, firstname: null, lastname: null };
      setVehicles((current) => current.map((item) =>
        item.vehicle_id === updatedVehicle.vehicle_id ? updatedVehicle : item));
      setVehicleDetails(updatedVehicle);
      setUnassignMessage("Driver unassigned successfully.");
    } catch {
      requireFleetReconciliation("Unable to confirm unassignment. Reload fleet records and inspect the vehicle's driver before trying again.");
    } finally {
      unassignmentInFlight.current = false;
      setUnassigningVehicleId(null);
    }
  }

  // =========================================================
  // MAINTENANCE FUNCTIONS
  // =========================================================

  function clearMaintenanceForm() {
    setMaintenanceType("");
    setMaintenanceDescription("");
    setMaintenanceDate("");
    setMaintenanceOdometer("");
    setMaintenanceCost("");
  }

  async function handleLoadMaintenanceHistory(vehicleId, preserveFeedback = false) {
    if (maintenanceInFlight.current && !preserveFeedback) return;
    const version = ++maintenanceHistoryVersion.current;
    const id = String(vehicleId || "");
    setMaintenanceVehicleId(id);
    setMaintenanceRecords([]);
    setMaintenanceHistoryReady(false);
    setMaintenanceHistoryError("");
    if (!preserveFeedback) {
      setMaintenanceMessage("");
      setMaintenanceSuccess("");
      clearMaintenanceForm();
    }
    setMaintenanceLoading(Boolean(id));
    if (!id) return;
    try {
      const token = sessionStorage.getItem("token");
      if (!token) throw new Error("Session unavailable");
      const response = await apiFetch(`/vehicles/${id}/maintenance`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      const records = await readMaintenanceHistory(response, Number(id));
      if (version !== maintenanceHistoryVersion.current) return;
      setMaintenanceRecords(records);
      setMaintenanceHistoryReady(true);
    } catch {
      if (version === maintenanceHistoryVersion.current) setMaintenanceHistoryError("Unable to load maintenance history. Retry or sign in again.");
    } finally {
      if (version === maintenanceHistoryVersion.current) setMaintenanceLoading(false);
    }
  }

  async function runMaintenanceMutation(operation, record, payload) {
    if (maintenanceInFlight.current || maintenanceLoading || !maintenanceHistoryReady) return;
    const vehicle = vehicles.find((item) => item.vehicle_id === Number(maintenanceVehicleId));
    if (!vehicle) return;
    const actions = maintenanceActions(vehicle, maintenanceRecords);
    if (operation === "start" ? !actions.canStart :
        operation === "complete" ? actions.completeId !== record?.maintenance_id :
        actions.readyId !== record?.maintenance_id) return;

    maintenanceInFlight.current = true;
    setMaintenanceSaving(operation);
    setMaintenanceMessage("");
    setMaintenanceSuccess("");
    try {
      const token = sessionStorage.getItem("token");
      if (!token) {
        setMaintenanceMessage("Your session has expired. Please sign in again.");
        return;
      }
      const base = `/vehicles/${vehicle.vehicle_id}/maintenance`;
      const path = operation === "start" ? base : `${base}/${record.maintenance_id}${operation === "ready" ? "/confirm-ready" : ""}`;
      const response = await apiFetch(path, {
        method: operation === "start" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        ...(operation === "ready" ? {} : { body: JSON.stringify(operation === "start" ? payload : { status: "completed" }) }),
        signal: AbortSignal.timeout(20000),
      });
      const result = await readMaintenanceMutation(response, operation, vehicle.vehicle_id, record?.maintenance_id);
      setVehicles((current) => current.map((item) => {
        if (item.vehicle_id !== vehicle.vehicle_id) return item;
        if (operation === "ready") return { ...item, ...result.vehicle };
        if (operation === "start") return { ...item, status: "maintenance", assigned_driver_id: null, firstname: null, lastname: null, current_odometer: Math.max(item.current_odometer, result.maintenance.odometer_reading) };
        return { ...item, current_odometer: Math.max(item.current_odometer, result.maintenance.odometer_reading) };
      }));
      setMaintenanceSuccess(operation === "start" ? "Maintenance started successfully." :
        operation === "complete" ? "Maintenance completed. Confirm readiness before returning this vehicle to service." :
        "Vehicle readiness confirmed. The vehicle is available again.");
      if (operation === "start") clearMaintenanceForm();
      await handleLoadMaintenanceHistory(vehicle.vehicle_id, true);
    } catch {
      // A timeout or invalid response does not prove that a write failed.
      // Invalidate the old vehicle and history views and require reconciliation.
      requireFleetReconciliation("Unable to confirm the maintenance operation. Reload fleet records and inspect maintenance history before retrying.");
    } finally {
      maintenanceInFlight.current = false;
      setMaintenanceSaving("");
    }
  }

  function handleStartMaintenance(event) {
    event.preventDefault();
    if (maintenanceInFlight.current) return;
    setMaintenanceMessage("");
    setMaintenanceSuccess("");
    const vehicle = vehicles.find((item) => item.vehicle_id === Number(maintenanceVehicleId));
    const result = validateMaintenanceStart({
      type: maintenanceType, description: maintenanceDescription, date: maintenanceDate,
      odometer: maintenanceOdometer, cost: maintenanceCost,
    }, vehicle);
    if (!result.ok) {
      setMaintenanceMessage(result.message);
      return;
    }
    return runMaintenanceMutation("start", null, result.payload);
  }

  function handleCompleteMaintenance(record) {
    return runMaintenanceMutation("complete", record);
  }

  function handleConfirmVehicleReady(record) {
    return runMaintenanceMutation("ready", record);
  }

  // =========================================================
  // DASHBOARD RENDERING
  // =========================================================

  const operationPending = vehicleSaving || assignmentSaving || unassigningVehicleId !== null || Boolean(maintenanceSaving) || fuelSaving;

  function navigateFleet(view,vehicleId="") {
    if (vehicleSaveInFlight.current || assignmentInFlight.current || unassignmentInFlight.current ||
        maintenanceInFlight.current || fuelSaveInFlight.current) return false;
    if (view !== fleetView) closeVehicleDialog();
    setSelectedDriverId(null);
    setNavigationState({view,financialVehicleId:view==="financial-requests"?String(vehicleId):""});
    return true;
  }

  function openVehicleFilter(status) {
    if (!navigateFleet("vehicles")) return;
    closeVehicleDialog();
    setVehicleSearch("");
    setVehicleStatusFilter(status);
  }

  function openDriverProfile(id) {
    if (typeof id === "string" && id.trim() && navigateFleet("drivers")) setSelectedDriverId(id);
  }

  function openOverviewVehicle(id) {
    const vehicle = vehicles.find(item => item.vehicle_id === id);
    if (!vehicle || !navigateFleet("vehicles")) return;
    closeVehicleDialog();
    setVehicleSearch("");
    setVehicleStatusFilter("all");
    handleViewVehicle(vehicle);
  }

  return (
    <DashboardLayout title="Fleet Manager Dashboard" className="fleet-manager-dashboard"
      busy={operationPending} currentSection={fleetSectionLabel(fleetView)}
      navigation={(closeMenu) => <FleetNavigation fleetView={fleetView} disabled={operationPending}
        setFleetView={(view) => {
          if (navigateFleet(view)) closeMenu();
        }} />}>
            <FleetLoadState state={vehicleLoadState} message={vehicleLoadMessage} onRetry={retryVehicleLoad} busy={operationPending} />
            {/* =================================================
                OVERVIEW
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "overview" && (
              <FleetOverview
                vehicles={vehicles}
                busy={operationPending}
                onNavigate={navigateFleet}
                onFilter={openVehicleFilter}
                onOpenVehicle={openOverviewVehicle}
              />
            )}

            {/* =================================================
                VEHICLES
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "vehicles" && (
              <VehicleManagementPanel
                assignmentMessage={assignmentMessage}
                assignmentSuccess={assignmentSuccess}
                assignmentSaving={assignmentSaving}
                driversLoading={driversLoading}
                driversLoaded={driversLoaded}
                onRetryDrivers={loadApprovedDrivers}
                onCloseDialog={closeVehicleDialog}
                onCloseAssignment={closeAssignmentDialog}
                onOpenDriver={openDriverProfile}
                onLoadMaintenance={handleLoadMaintenanceHistory}
                onManageMaintenance={id => { if (navigateFleet("maintenance")) handleLoadMaintenanceHistory(id); }}
                maintenanceVehicleId={maintenanceVehicleId}
                maintenanceRecords={maintenanceRecords}
                maintenanceLoading={maintenanceLoading}
                maintenanceHistoryReady={maintenanceHistoryReady}
                maintenanceHistoryError={maintenanceHistoryError}
                busy={operationPending}
                availableVehicles={availableVehicles}
                employees={employees}
                filteredVehicles={filteredVehicles}
                handleAssignFromDetails={handleAssignFromDetails}
                handleSubmitAssignment={handleSubmitAssignment}
                handleUnassignVehicle={handleUnassignVehicle}
                handleViewVehicle={handleViewVehicle}
                selectedEmployee={selectedEmployee}
                selectedVehicle={selectedVehicle}
                setAssignmentMessage={setAssignmentMessage}
                setSelectedEmployee={setSelectedEmployee}
                setVehicleSearch={setVehicleSearch}
                setVehicleStatusFilter={setVehicleStatusFilter}
                unassignMessage={unassignMessage}
                unassigningVehicleId={unassigningVehicleId}
                vehicleDetails={vehicleDetails ? vehicles.find(vehicle => vehicle.vehicle_id === vehicleDetails.vehicle_id) ?? null : null}
                vehicleSearch={vehicleSearch}
                vehicleStatusFilter={vehicleStatusFilter}
                vehicles={vehicles}
                vehiclesInmaintenance={vehiclesInmaintenance}
                vehiclesInuse={vehiclesInuse}
                vehiclesOutofService={vehiclesOutofService}
              />
            )}

            {vehicleLoadState === "ready" && fleetView === "drivers" && (
              <DriverWorkspace vehicles={vehicles} selectedDriverId={selectedDriverId} onSelectDriver={setSelectedDriverId} onOpenVehicle={openOverviewVehicle} busy={operationPending}/>
            )}

            {vehicleLoadState === "ready" && fleetView === "financial-requests" && (<FinancialWorkspace initialVehicleId={financialVehicleId} vehicles={vehicles} drafts={savedFuelDrafts} loading={fuelDraftsLoading} ready={fuelDraftsReady} error={fuelDraftsMessage} onRefresh={loadFuelDrafts} onNavigate={navigateFleet} busy={operationPending}/>)}

            {vehicleLoadState === "ready" && fleetView === "communications" && (<CommunicationWorkspace busy={operationPending}/>)}

            {vehicleLoadState === "ready" && fleetView === "documents" && (<DocumentWorkspace vehicles={vehicles} busy={operationPending}/>)}

            {vehicleLoadState === "ready" && fleetView === "trips" && (
              <TripWorkspace vehicles={vehicles} busy={operationPending}/>
            )}

            {/* =================================================
                ADD VEHICLE
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "add-vehicle" && (
              <VehicleRegistration
                plateNumber={plateNumber}
                setPlateNumber={setPlateNumber}
                make={make}
                setMake={setMake}
                model={model}
                setModel={setModel}
                year={year}
                setYear={setYear}
                currentOdometer={currentOdometer}
                setCurrentOdometer={setCurrentOdometer}
                handleAddVehicle={handleAddVehicle}
                saving={vehicleSaving}
                error={vehicleSaveError}
                success={vehicleSaveSuccess}
              />
            )}

            {/* =================================================
                VEHICLE MAINTENANCE
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "maintenance" && (
              <MaintenancePanel
                onPrepareBudget={id=>navigateFleet("financial-requests",id)}
                vehicles={vehicles}
                maintenanceVehicleId={maintenanceVehicleId}
                maintenanceRecords={maintenanceRecords}
                maintenanceMessage={maintenanceMessage}
                maintenanceLoading={maintenanceLoading}
                maintenanceHistoryReady={maintenanceHistoryReady}
                maintenanceHistoryError={maintenanceHistoryError}
                maintenanceSuccess={maintenanceSuccess}
                maintenanceSaving={maintenanceSaving}
                maintenanceType={maintenanceType}
                setMaintenanceType={setMaintenanceType}
                maintenanceDescription={maintenanceDescription}
                setMaintenanceDescription={setMaintenanceDescription}
                maintenanceDate={maintenanceDate}
                setMaintenanceDate={setMaintenanceDate}
                maintenanceOdometer={maintenanceOdometer}
                setMaintenanceOdometer={setMaintenanceOdometer}
                maintenanceCost={maintenanceCost}
                setMaintenanceCost={setMaintenanceCost}
                handleLoadMaintenanceHistory={handleLoadMaintenanceHistory}
                handleStartMaintenance={handleStartMaintenance}
                handleCompleteMaintenance={handleCompleteMaintenance}
                handleConfirmVehicleReady={handleConfirmVehicleReady}
              />
            )}

            {/* =================================================
                FUEL PLANNING
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "fuel-planning" && (
              <FuelPlanningPanel
                fuelBudgetMonth={fuelBudgetMonth}
                fuelPlan={fuelPlan}
                fuelSuccess={fuelSuccess}
                fuelNeedsReview={fuelNeedsReview}
                fuelDraftsReady={fuelDraftsReady}
                onAcknowledgeReview={() => { if (fuelDraftsReady && !fuelDraftsLoading) setFuelNeedsReview(false); }}
                fuelDraftsLoading={fuelDraftsLoading}
                fuelDraftsMessage={fuelDraftsMessage}
                fuelJustification={fuelJustification}
                fuelMessage={fuelMessage}
                fuelSaving={fuelSaving}
                handleFuelEntryChange={handleFuelEntryChange}
                handleSaveFuelDraft={handleSaveFuelDraft}
                handleSelectFuelDraft={handleSelectFuelDraft}
                loadFuelDrafts={loadFuelDrafts}
                savedFuelDrafts={savedFuelDrafts}
                selectedFuelDraft={selectedFuelDraft}
                setFuelBudgetMonth={setFuelBudgetMonth}
                setFuelEnergyTypes={setFuelEnergyTypes}
                setFuelIncluded={setFuelIncluded}
                setFuelJustification={setFuelJustification}
                clearFuelFeedback={() => { setFuelMessage(""); setFuelSuccess(""); }}
                setSelectedFuelDraft={setSelectedFuelDraft}
                vehicles={vehicles}
              />
            )}
    </DashboardLayout>
  );
}

export default FleetManager;

import { apiFetch } from "../../services/api.js";
import { useState, useEffect, useCallback, useRef } from "react";
import "./fleet-manager.css";
import FleetNavigation from "./components/FleetNavigation.jsx";
import FleetOverview from "./components/FleetOverview.jsx";
import VehicleRegistration from "./vehicles/VehicleRegistration.jsx";
import { validateVehicleRegistration, readVehicleCreationResponse } from "./vehicles/vehicle-registration.js";
import MaintenancePanel from "./maintenance/MaintenancePanel.jsx";
import { validateMaintenanceStart, readMaintenanceHistory, readMaintenanceMutation, maintenanceActions } from "./maintenance/maintenance-workflow.js";
import FuelPlanningPanel from "./fuel-planning/FuelPlanningPanel.jsx";
import VehicleManagementPanel from "./vehicles/VehicleManagementPanel.jsx";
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
  const [fleetView, setFleetView] = useState("overview");
  const [vehicleSaving, setVehicleSaving] = useState(false);
  const [vehicleSaveError, setVehicleSaveError] = useState("");
  const [vehicleSaveSuccess, setVehicleSaveSuccess] = useState("");
  const vehicleSaveInFlight = useRef(false);
  const [vehicleLoadState, setVehicleLoadState] = useState("loading");
  const [vehicleLoadMessage, setVehicleLoadMessage] = useState("");
  const [vehicleLoadAttempt, setVehicleLoadAttempt] = useState(0);

  function retryVehicleLoad() {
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
  const [fuelEnergyTypes, setFuelEnergyTypes] = useState({});
  const [fuelSaving, setFuelSaving] = useState(false);

  // Saved fuel budget drafts
  const [savedFuelDrafts, setSavedFuelDrafts] = useState([]);
  const [fuelDraftsLoading, setFuelDraftsLoading] = useState(false);
  const [fuelDraftsMessage, setFuelDraftsMessage] = useState("");
  const [selectedFuelDraft, setSelectedFuelDraft] = useState(null);

  // =========================================================
  // FUEL PLANNING FUNCTIONS
  // =========================================================

  function getFuelVehicleSettings(vehicle) {
    const vehicleId = vehicle.vehicle_id;

    return {
      entry: fuelEntries[vehicleId] || {},
      energyType: fuelEnergyTypes[vehicleId] || "diesel",
      isIncluded:
        fuelIncluded[vehicleId] ??
        (vehicle.status !== "out of service" &&
          vehicle.status !== "maintenance"),
    };
  }

  function handleFuelEntryChange(vehicleId, field, value) {
    setFuelEntries(function (currentEntries) {
      return {
        ...currentEntries,
        [vehicleId]: {
          ...currentEntries[vehicleId],
          [field]: value,
        },
      };
    });

    setFuelMessage("");
  }

  async function handleSaveFuelDraft() {
    setFuelMessage("");

    if (!fuelBudgetMonth || !fuelJustification.trim()) {
      setFuelMessage(
        "Please select a budget month and provide an operational justification.",
      );
      return;
    }

    if (vehicles.length === 0) {
      setFuelMessage("Add vehicles before saving a fuel budget.");
      return;
    }

    const token = sessionStorage.getItem("token");

    if (!token) {
      setFuelMessage("Your session has expired. Please log in again.");
      return;
    }

    const items = vehicles.map(function (vehicle) {
      const vehicleId = vehicle.vehicle_id;
      const { entry, energyType, isIncluded } = getFuelVehicleSettings(vehicle);

      const usesElectricity =
        energyType === "electric" || energyType === "hybrid";

      const usesFuel =
        energyType === "petrol" ||
        energyType === "diesel" ||
        energyType === "hybrid";

      return {
        vehicle_id: vehicleId,
        energy_type: energyType,
        requested_litres: usesFuel ? Number(entry.requestedLitres || 0) : 0,
        price_per_litre: usesFuel ? Number(entry.pricePerLitre || 0) : 0,
        requested_kwh: usesElectricity ? Number(entry.requestedKwh || 0) : 0,
        price_per_kwh: usesElectricity ? Number(entry.pricePerKwh || 0) : 0,
        is_included: isIncluded,
      };
    });

    setFuelSaving(true);

    try {
      const response = await apiFetch("/fuel-planning", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          budget_month: fuelBudgetMonth,
          justification: fuelJustification.trim(),
          items: items,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        setFuelMessage(data.message || "Failed to save the fuel budget draft.");
        return;
      }

      setFuelMessage(
        `Fuel budget draft saved successfully. Proposal ID: ${data.proposal.proposal_id}`,
      );
      await loadFuelDrafts();
    } catch (error) {
      console.error("Failed to save fuel budget draft:", error);

      setFuelMessage(
        "Could not reach the server. Check that the backend is running and try again.",
      );
    } finally {
      setFuelSaving(false);
    }
  }

  const loadFuelDrafts = useCallback(async function () {
    setFuelDraftsLoading(true);
    setFuelDraftsMessage("");

    try {
      const token = sessionStorage.getItem("token");

      if (!token) {
        setFuelDraftsMessage("Please log in to view saved fuel drafts.");
        return;
      }

      const response = await apiFetch("/fuel-planning", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Failed to load saved fuel budget drafts.",
        );
      }

      setSavedFuelDrafts(Array.isArray(data.proposals) ? data.proposals : []);
    } catch (error) {
      console.error("Failed to load fuel budget drafts:", error);
      setFuelDraftsMessage(error.message);
    } finally {
      setFuelDraftsLoading(false);
    }
  }, []);

  function handleSelectFuelDraft(draft) {
    setSelectedFuelDraft(draft);
  }

  // =========================================================
  // FUEL BUDGET SUMMARY
  // =========================================================

  const fuelBudgetSummary = vehicles.reduce(
    function (summary, vehicle) {
      const { entry, energyType, isIncluded } = getFuelVehicleSettings(vehicle);

      if (!isIncluded) {
        return summary;
      }

      const requestedLitres = Number(entry.requestedLitres) || 0;
      const pricePerLitre = Number(entry.pricePerLitre) || 0;

      const requestedKwh = Number(entry.requestedKwh) || 0;
      const pricePerKwh = Number(entry.pricePerKwh) || 0;

      let petrolLitres = 0;
      let dieselLitres = 0;
      let hybridLitres = 0;
      let electricKwh = 0;
      let hybridKwh = 0;

      let petrolCost = 0;
      let dieselCost = 0;
      let electricCost = 0;
      let hybridFuelCost = 0;
      let hybridElectricCost = 0;

      if (energyType === "petrol") {
        petrolLitres = requestedLitres;
        petrolCost = requestedLitres * pricePerLitre;
      } else if (energyType === "diesel") {
        dieselLitres = requestedLitres;
        dieselCost = requestedLitres * pricePerLitre;
      } else if (energyType === "electric") {
        electricKwh = requestedKwh;
        electricCost = requestedKwh * pricePerKwh;
      } else if (energyType === "hybrid") {
        hybridLitres = requestedLitres;
        hybridKwh = requestedKwh;

        hybridFuelCost = requestedLitres * pricePerLitre;
        hybridElectricCost = requestedKwh * pricePerKwh;
      }

      return {
        vehicleCount: summary.vehicleCount + 1,

        petrolLitres: summary.petrolLitres + petrolLitres,
        dieselLitres: summary.dieselLitres + dieselLitres,
        hybridLitres: summary.hybridLitres + hybridLitres,

        electricKwh: summary.electricKwh + electricKwh,
        hybridKwh: summary.hybridKwh + hybridKwh,

        totalFuelLitres:
          summary.totalFuelLitres + petrolLitres + dieselLitres + hybridLitres,

        totalElectricityKwh:
          summary.totalElectricityKwh + electricKwh + hybridKwh,

        petrolCost: summary.petrolCost + petrolCost,
        dieselCost: summary.dieselCost + dieselCost,
        electricCost: summary.electricCost + electricCost,
        hybridFuelCost: summary.hybridFuelCost + hybridFuelCost,
        hybridElectricCost: summary.hybridElectricCost + hybridElectricCost,

        totalCost:
          summary.totalCost +
          petrolCost +
          dieselCost +
          electricCost +
          hybridFuelCost +
          hybridElectricCost,
      };
    },
    {
      vehicleCount: 0,

      petrolLitres: 0,
      dieselLitres: 0,
      hybridLitres: 0,

      electricKwh: 0,
      hybridKwh: 0,
      totalFuelLitres: 0,
      totalElectricityKwh: 0,

      petrolCost: 0,
      dieselCost: 0,
      electricCost: 0,
      hybridFuelCost: 0,
      hybridElectricCost: 0,

      totalCost: 0,
    },
  );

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

  useEffect(
    function () {
      if (vehicleLoadState === "ready" && fleetView === "fuel-planning") {
        loadFuelDrafts();
      }
    },
    [fleetView, loadFuelDrafts, vehicleLoadState],
  );

  // =========================================================
  // VEHICLE STATUS COUNTS
  // =========================================================

  const availableVehicles = vehicles.filter(function (vehicle) {
    return vehicle.status === "available";
  }).length;

  const vehiclesInuse = vehicles.filter(function (vehicle) {
    return vehicle.status === "in use";
  }).length;

  const vehiclesOutofService = vehicles.filter(function (vehicle) {
    return vehicle.status === "out of service";
  }).length;

  const vehiclesInmaintenance = vehicles.filter(function (vehicle) {
    return vehicle.status === "maintenance";
  }).length;
  // =========================================================
  // VEHICLE SEARCH AND FILTERING
  // =========================================================

  const filteredVehicles = vehicles.filter(function (vehicle) {
    const searchTerm = vehicleSearch.trim().toLowerCase();

    const vehicleInformation = [
      vehicle.plate_number,
      vehicle.make,
      vehicle.model,
      vehicle.year,
      vehicle.firstname,
      vehicle.lastname,
      vehicle.driver_name,
      vehicle.assigned_driver_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const matchesSearch =
      searchTerm === "" || vehicleInformation.includes(searchTerm);

    const matchesStatus =
      vehicleStatusFilter === "all" || vehicle.status === vehicleStatusFilter;

    return matchesSearch && matchesStatus;
  });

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
        setVehicleSaveError(result.message);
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
      setVehicleSaveError("Unable to confirm registration. Check the vehicle list after refreshing before trying again.");
    } finally {
      clearTimeout(timeout);
      vehicleSaveInFlight.current = false;
      setVehicleSaving(false);
    }
  }

  // =========================================================
  // VEHICLE DETAILS AND ASSIGNMENT
  // =========================================================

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
    setVehicleDetails(null);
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
      setVehicles((current) => current.map((vehicle) =>
        vehicle.vehicle_id === updatedVehicle.vehicle_id ? updatedVehicle : vehicle));
      setAssignmentSuccess(true);
    } catch {
      setAssignmentMessage("Unable to confirm assignment. Close this dialog and refresh the vehicle list before trying again.");
      setDriversLoaded(false);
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
      setUnassignMessage("Unable to confirm unassignment. Refresh the vehicle list before trying again.");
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
      maintenanceHistoryVersion.current += 1;
      setMaintenanceHistoryReady(false);
      setMaintenanceRecords([]);
      setMaintenanceVehicleId("");
      setMaintenanceLoading(false);
      setMaintenanceMessage("");
      setVehicleLoadMessage("Unable to confirm the maintenance operation. Reload fleet records and inspect maintenance history before retrying.");
      setVehicleLoadState("error");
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

  return (
    <>
      <div className="fleet-manager-dashboard">
        <header className="fleet-manager-page-heading">
          <h1 className="fleet-manager-brand">FMR</h1>
          <p className="fleet-manager-page-title">Fleet Manager Dashboard</p>
        </header>

        {/* Responsive dashboard layout */}
        <div className="fleet-manager-layout">
          {/* Dashboard navigation */}
          <FleetNavigation
            fleetView={fleetView}
            setFleetView={(view) => {
              if (!maintenanceInFlight.current) setFleetView(view);
            }}
          />

          {/* Main dashboard content */}
          <main className="fleet-manager-content">
            {vehicleLoadState !== "ready" && (
              <FleetLoadState state={vehicleLoadState} message={vehicleLoadMessage} onRetry={retryVehicleLoad} />
            )}
            {/* =================================================
                OVERVIEW
            ================================================= */}
            {vehicleLoadState === "ready" && fleetView === "overview" && (
              <FleetOverview
                availableVehicles={availableVehicles}
                vehiclesInuse={vehiclesInuse}
                vehiclesOutofService={vehiclesOutofService}
                vehiclesInmaintenance={vehiclesInmaintenance}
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
                vehicleDetails={vehicleDetails}
                vehicleSearch={vehicleSearch}
                vehicleStatusFilter={vehicleStatusFilter}
                vehicles={vehicles}
                vehiclesInmaintenance={vehiclesInmaintenance}
                vehiclesInuse={vehiclesInuse}
                vehiclesOutofService={vehiclesOutofService}
              />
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
                fuelBudgetSummary={fuelBudgetSummary}
                fuelDraftsLoading={fuelDraftsLoading}
                fuelDraftsMessage={fuelDraftsMessage}
                fuelEnergyTypes={fuelEnergyTypes}
                fuelEntries={fuelEntries}
                fuelIncluded={fuelIncluded}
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
                setFuelMessage={setFuelMessage}
                setSelectedFuelDraft={setSelectedFuelDraft}
                vehicles={vehicles}
              />
            )}
          </main>
        </div>
      </div>
    </>
  );
}

export default FleetManager;

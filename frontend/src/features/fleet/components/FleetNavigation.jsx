import DashboardNavigation from "../../../shared/components/DashboardNavigation.jsx";

const navigationItems = [
  { id: "overview", label: "Overview" },
  { id: "vehicles", label: "Vehicles" },
  { id: "add-vehicle", label: "Add Vehicle" },
  { id: "maintenance", label: "Maintenance" },
  { id: "fuel-planning", label: "Fuel Planning" },
];

export default function FleetNavigation({ fleetView, setFleetView, disabled = false }) {
  return <DashboardNavigation items={navigationItems} active={fleetView} onChange={setFleetView}
    disabled={disabled} label="Fleet manager navigation" />;
}

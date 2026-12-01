import DashboardNavigation from "../../../shared/components/DashboardNavigation.jsx";

const navigationItems = [
  { id: "overview", icon: "overview", label: "Overview" },
  { id: "vehicles", icon: "vehicle", label: "Vehicles" },
  { id: "add-vehicle", icon: "add", label: "Add Vehicle" },
  { id: "maintenance", icon: "maintenance", label: "Maintenance" },
  { id: "fuel-planning", icon: "fuel", label: "Fuel Planning" },
];

export default function FleetNavigation({ fleetView, setFleetView, disabled = false }) {
  return <DashboardNavigation items={navigationItems} active={fleetView} onChange={setFleetView}
    disabled={disabled} label="Fleet manager navigation" />;
}

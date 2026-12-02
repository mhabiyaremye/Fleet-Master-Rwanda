import DashboardNavigation from "../../../shared/components/DashboardNavigation.jsx";
import { fleetNavigationGroups } from "./fleet-navigation.js";

export default function FleetNavigation({ fleetView, setFleetView, disabled = false }) {
  return <DashboardNavigation groups={fleetNavigationGroups} active={fleetView} onChange={setFleetView}
    disabled={disabled} label="Fleet manager navigation" />;
}

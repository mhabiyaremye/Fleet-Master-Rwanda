import { countFleetStatuses, hasKnownFleetStatus } from "../vehicles/fleet-selectors.js";

export const overviewStatusDefinitions = Object.freeze([
  { status:"available", key:"availableVehicles", label:"Available", icon:"vehicle", variant:"success" },
  { status:"in use", key:"vehiclesInuse", label:"In use", icon:"route", variant:"info" },
  { status:"maintenance", key:"vehiclesInmaintenance", label:"Under maintenance", icon:"maintenance", variant:"warning" },
  { status:"out of service", key:"vehiclesOutofService", label:"Out of service", icon:"alert", variant:"danger" },
  { status:"unknown", key:"unknownVehicles", label:"Unknown status", icon:"alert", variant:"neutral" },
]);

/** Snapshot only: availability is the share recorded as available, not historical utilization or roadworthiness. */
export function buildFleetOverview(vehicles) {
  const total = vehicles.length;
  const counts = countFleetStatuses(vehicles);
  const unknownVehicles = total - Object.values(counts).reduce((sum, value) => sum + value, 0);
  const distribution = overviewStatusDefinitions.map(definition => ({
    ...definition, count: definition.key === "unknownVehicles" ? unknownVehicles : counts[definition.key],
  }));
  const unavailable = vehicles.filter(vehicle => vehicle.status === "out of service" || vehicle.status === "maintenance" || !hasKnownFleetStatus(vehicle));
  // Stable grouping preserves source order within each status.
  const attention = ["out of service", "maintenance", "unknown"].flatMap(status =>
    unavailable.filter(vehicle => status === "unknown" ? !hasKnownFleetStatus(vehicle) : vehicle.status === status));
  const assigned = vehicles.filter(vehicle => Boolean(vehicle.assigned_driver_id));
  return {
    total, counts, distribution, unknownVehicles,
    availability: total === 0 ? null : Math.round(counts.availableVehicles * 100 / total),
    attention, assigned,
  };
}

// Pure selectors: preserve API status values and source ordering.
const knownStatuses = new Set(["available", "in use", "maintenance", "out of service"]);
export const hasKnownFleetStatus = vehicle => knownStatuses.has(vehicle.status);
export function countFleetStatuses(vehicles) {
  const counts = {
    availableVehicles: 0,
    vehiclesInuse: 0,
    vehiclesOutofService: 0,
    vehiclesInmaintenance: 0,
  };
  for (const vehicle of vehicles) {
    switch (vehicle.status) {
      case "available": counts.availableVehicles++; break;
      case "in use": counts.vehiclesInuse++; break;
      case "out of service": counts.vehiclesOutofService++; break;
      case "maintenance": counts.vehiclesInmaintenance++; break;
      default: break;
    }
  }
  return counts;
}

export function filterFleetVehicles(vehicles, query, status) {
  const term = query.trim().toLowerCase();
  if (!term && status === "all") return vehicles;
  return vehicles.filter(vehicle => {
    if (status === "unknown") {
      if (hasKnownFleetStatus(vehicle)) return false;
    } else if (status !== "all" && vehicle.status !== status) return false;
    if (!term) return true;
    return [
      vehicle.plate_number, vehicle.make, vehicle.model, vehicle.year,
      vehicle.firstname, vehicle.lastname, vehicle.driver_name, vehicle.assigned_driver_name,
    ].filter(Boolean).join(" ").toLowerCase().includes(term);
  });
}

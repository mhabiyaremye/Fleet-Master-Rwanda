/** Reject invalid or unsuccessful list responses rather than inventing an empty fleet. */
export async function readVehicleListResponse(response) {
  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: "Unable to access fleet records. Please sign in again or contact your administrator." };
  }
  if (!response.ok) return { ok: false, message: "Unable to load vehicles. Please try again." };
  const data = await response.json();
  if (data?.success !== true || !Array.isArray(data.vehicles) ||
      !data.vehicles.every((vehicle) => vehicle && typeof vehicle === "object" && Number.isSafeInteger(vehicle.vehicle_id) && vehicle.vehicle_id > 0 && typeof vehicle.status === "string")) {
    return { ok: false, message: "Unable to load valid fleet records. Please try again." };
  }
  return { ok: true, vehicles: data.vehicles };
}

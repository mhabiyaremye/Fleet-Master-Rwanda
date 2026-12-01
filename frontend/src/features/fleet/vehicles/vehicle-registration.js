// Match the deployed baseline schema and existing POST /vehicles contract.
export const MAX_VEHICLE_TEXT = 20;
export const MAX_ODOMETER = 2147483647;
export const MIN_YEAR = 1980;
const uncertain = "Unable to confirm registration. Check the vehicle list after refreshing before trying again.";

export function validateVehicleRegistration(fields, currentYear = new Date().getFullYear()) {
  const plate = fields.plateNumber.trim();
  const make = fields.make.trim();
  const model = fields.model.trim();
  if ([plate, make, model].some(value => !value || Array.from(value).length > MAX_VEHICLE_TEXT || Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))) {
    return { ok: false, message: "Enter a plate number, make and model of at most 20 characters each." };
  }
  const year = Number(fields.year);
  if (!/^[1-9]\d*$/.test(fields.year) || !Number.isSafeInteger(year) || year < MIN_YEAR || year > currentYear + 1) {
    return { ok: false, message: "Enter a valid manufacturing year." };
  }
  const odometer = Number(fields.currentOdometer);
  if (!/^(0|[1-9]\d*)$/.test(fields.currentOdometer) || !Number.isSafeInteger(odometer) || odometer > MAX_ODOMETER) {
    return { ok: false, message: "Enter a valid nonnegative whole-kilometre odometer reading." };
  }
  return { ok: true, payload: { plate_number: plate, make, model, year, current_odometer: odometer } };
}

export async function readVehicleCreationResponse(response) {
  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: "Unable to register a vehicle with your current access. Please sign in again or contact your administrator." };
  }
  if (response.status === 409) return { ok: false, requiresRefresh: true, message: "A vehicle with this plate number may already exist. Reload fleet records and inspect the vehicle list." };
  if (response.status === 400) return { ok: false, message: "The vehicle details were rejected. Check the form and try again." };
  if (!response.ok) return { ok: false, requiresRefresh: true, message: uncertain };
  const data = await response.json();
  const vehicle = data?.vehicle;
  if (data?.success !== true || !vehicle || !Number.isSafeInteger(vehicle.vehicle_id) || vehicle.vehicle_id <= 0 ||
      typeof vehicle.plate_number !== "string" || typeof vehicle.status !== "string") {
    return { ok: false, requiresRefresh: true, message: uncertain };
  }
  return { ok: true, vehicle };
}

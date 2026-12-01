const MAX_ODOMETER = 2147483647;

export function maintenanceActions(vehicle, records) {
  const result = { canStart: false, completeId: null, readyId: null };
  if (!vehicle) return result;
  const active = records.filter((record) => record.status === "in progress");
  const latest = records.filter((record) => record.status !== "cancelled").reduce((current, record) => {
    if (!current) return record;
    const difference = Date.parse(record.created_at) - Date.parse(current.created_at);
    return difference > 0 || (difference === 0 && record.maintenance_id > current.maintenance_id) ? record : current;
  }, null);
  result.canStart = ["available", "in use"].includes(vehicle.status) && active.length === 0;
  if (vehicle.status === "maintenance" && !vehicle.assigned_driver_id) {
    if (active.length === 1) result.completeId = active[0].maintenance_id;
    if (!active.length && latest?.status === "completed" && !latest.ready_confirmed_at) result.readyId = latest.maintenance_id;
  }
  return result;
}

export function validateMaintenanceStart(fields, vehicle) {
  const invalid = (message) => ({ ok: false, message });
  if (!vehicle || !["available", "in use"].includes(vehicle.status)) return invalid("Select a vehicle eligible for maintenance.");
  if (!fields.type.trim() || fields.type.trim().length > 100 || !fields.description.trim()) return invalid("Enter a maintenance type and description.");
  const date = fields.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000") || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return invalid("Enter a valid maintenance date.");
  const odometer = Number(fields.odometer);
  if (!/^(0|[1-9]\d*)$/.test(fields.odometer) || !Number.isSafeInteger(odometer) || odometer > MAX_ODOMETER || odometer < vehicle.current_odometer) return invalid("Enter a whole-kilometre reading at least as high as the current odometer.");
  const cost = fields.cost === "" ? "0" : fields.cost;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(cost)) return invalid("Enter a nonnegative cost with at most two decimal places.");
  return { ok: true, payload: { maintenance_type: fields.type.trim(), description: fields.description.trim(), maintenance_date: date, odometer_reading: odometer, cost } };
}

function validRecord(record, vehicleId) {
  return record && record.vehicle_id === vehicleId && Number.isSafeInteger(record.maintenance_id) &&
    record.maintenance_id > 0 && ["in progress", "completed", "cancelled"].includes(record.status) &&
    Number.isSafeInteger(record.odometer_reading) && record.odometer_reading >= 0 &&
    typeof record.created_at === "string" && Number.isFinite(Date.parse(record.created_at));
}

export async function readMaintenanceHistory(response, vehicleId) {
  if (!response.ok) throw new Error("Maintenance history request failed");
  const data = await response.json();
  if (data?.success !== true || !Array.isArray(data.maintenance_records) || !data.maintenance_records.every((record) => validRecord(record, vehicleId))) throw new Error("Invalid maintenance history");
  return data.maintenance_records;
}

export async function readMaintenanceMutation(response, operation, vehicleId, recordId) {
  if (!response.ok) throw new Error("Maintenance request failed");
  const data = await response.json();
  const record = data?.maintenance;
  if (data?.success !== true || !validRecord(record, vehicleId) || (operation !== "start" && record.maintenance_id !== recordId) ||
      record.status !== (operation === "start" ? "in progress" : "completed") ||
      (operation === "ready" ? !record.ready_confirmed_at : Boolean(record.ready_confirmed_at))) throw new Error("Invalid maintenance result");
  if (operation === "ready" && (data.vehicle?.vehicle_id !== vehicleId || data.vehicle.status !== "available")) throw new Error("Invalid readiness result");
  return data;
}

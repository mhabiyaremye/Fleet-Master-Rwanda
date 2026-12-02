import { readApprovedDrivers } from "../vehicles/assignment-response.js";

/** Whitelist the fields that belong in an approved-driver directory. */
export async function readDriverDirectory(response) {
  const records = await readApprovedDrivers(response);
  const ids = new Set();
  return records.map(({ employee_id, firstname, lastname }) => {
    if (ids.has(employee_id)) throw new Error("Duplicate driver reference");
    ids.add(employee_id);
    return { employee_id, firstname, lastname };
  });
}
export function driverName(driver) {
  return [driver.firstname,driver.lastname].map(value=>value.trim()).filter(Boolean).join(" ") || "Name not recorded";
}
/** Exact employee reference match, never name matching or inferred availability. */
export function driverVehicles(vehicles, employeeId) {
  return vehicles.filter(vehicle=>vehicle.assigned_driver_id === employeeId);
}
export function filterDrivers(drivers, vehicles, query, custody) {
  const term=query.trim().toLocaleLowerCase("en-RW");
  const assigned=new Set(vehicles.map(vehicle=>vehicle.assigned_driver_id).filter(Boolean));
  return drivers.filter(driver=>{
    if(custody==="assigned" && !assigned.has(driver.employee_id)) return false;
    if(custody==="unassigned" && assigned.has(driver.employee_id)) return false;
    return !term || (driverName(driver)+" "+driver.employee_id).toLocaleLowerCase("en-RW").includes(term);
  });
}

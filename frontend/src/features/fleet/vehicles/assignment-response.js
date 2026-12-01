export async function readApprovedDrivers(response) {
  if (!response.ok) throw new Error("Driver retrieval failed");
  const data = await response.json();
  if (data?.success !== true || !Array.isArray(data.employees) ||
      !data.employees.every((employee) => employee && typeof employee.employee_id === "string" && employee.employee_id.trim() && typeof employee.firstname === "string" && typeof employee.lastname === "string")) {
    throw new Error("Invalid driver response");
  }
  return data.employees;
}

export async function readAssignmentResponse(response, vehicleId, employeeId) {
  if (!response.ok) throw new Error("Vehicle assignment request failed");
  const data = await response.json();
  const vehicle = data?.vehicle;
  if (data?.success !== true || !vehicle || vehicle.vehicle_id !== vehicleId ||
      vehicle.assigned_driver_id !== employeeId ||
      vehicle.status !== (employeeId === null ? "available" : "in use")) {
    throw new Error("Invalid assignment response");
  }
  return vehicle;
}

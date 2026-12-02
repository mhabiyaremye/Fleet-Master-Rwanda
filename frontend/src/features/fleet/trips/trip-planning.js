export const emptyTripPlan = () => ({purpose:"",origin:"",destination:"",departure:"",returnDate:"",vehicleId:"",driverId:"",budget:""});
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value+"T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
}
export function planningVehicles(vehicles) {
  return vehicles.filter(v=>["available","in use"].includes(v.status));
}
export function validateTripPlan(plan,vehicles,drivers) {
  for (const field of ["purpose","origin","destination"]) {
    if (typeof plan[field]!=="string" || !plan[field].trim() || plan[field].trim().length>200) return {ok:false,message:"Enter purpose, departure location and destination (up to 200 characters each)."};
  }
  if (!validDate(plan.departure) || !validDate(plan.returnDate) || plan.returnDate<plan.departure) return {ok:false,message:"Enter valid dates with return on or after departure."};
  const vehicle=planningVehicles(vehicles).find(v=>String(v.vehicle_id)===plan.vehicleId);
  if (!vehicle) return {ok:false,message:"Select a vehicle recorded as available or in use."};
  const driver=drivers.find(d=>d.employee_id===plan.driverId);
  if (!driver) return {ok:false,message:"Select an approved driver account."};
  if (vehicle.assigned_driver_id && vehicle.assigned_driver_id!==driver.employee_id) return {ok:false,message:"Selected vehicle has a different recorded driver reference."};
  if (!/^\d{1,12}$/.test(plan.budget)) return {ok:false,message:"Enter a non-negative whole RWF amount (up to 12 digits)."};
  return {ok:true,plan:{purpose:plan.purpose.trim(),origin:plan.origin.trim(),destination:plan.destination.trim(),departure:plan.departure,returnDate:plan.returnDate,vehicleId:vehicle.vehicle_id,driverId:driver.employee_id,budget:Number(plan.budget)}};
}

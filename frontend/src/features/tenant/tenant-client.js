// Pure request adapter; caller supplies the authenticated request function.
export async function tenantRequest(request,token,path,{method="GET",body,signal}={}){
 if(typeof token!=="string"||!token||!path.startsWith("/")||path.startsWith("//"))throw Error("Session or endpoint unavailable");
 const response=await request("/api/tenant"+path,{method,headers:{Authorization:"Bearer "+token,...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",signal:signal??AbortSignal.timeout(15000)});
 if(!response.ok){
  const message={400:"Check the submitted information.",401:"Sign in again.",403:"This operation is not permitted.",404:"The record is unavailable.",409:"The record has changed or the operation conflicts with current data."}[response.status]||"The operation could not be confirmed.";
  throw Error(message);
 }
 const data=await response.json();
 if(data?.success!==true)throw Error("Unexpected server response.");
 return data;
}
export function tripPayload(plan,vehicles){
 const vehicle=vehicles.find(v=>String(v.vehicle_id)===plan.vehicleId);
 if(!vehicle||vehicle.status!=="in use"||!vehicle.assignment_id||!vehicle.assigned_membership_id)throw Error("Select a vehicle with an active driver assignment.");
 return {vehicle_id:vehicle.vehicle_id,assignment_id:vehicle.assignment_id,driver_membership_id:vehicle.assigned_membership_id,purpose:plan.purpose,origin:plan.origin,destination:plan.destination,departure_date:plan.departure,return_date:plan.returnDate,estimated_budget:plan.budget};
}

export function employeeDirectoryPath(search="",after="0"){
 return "/employees?"+new URLSearchParams({limit:"15",after,search}).toString();
}

export function employeeDetailsPath(id){
 if(typeof id!=="string"||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)throw Error("Invalid employee record.");
 return "/employees/"+id;
}

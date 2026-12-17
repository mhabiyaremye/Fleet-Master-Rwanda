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

export const membershipStatuses=Object.freeze(["pending","approved","deactivated","rejected"]);
export const employeeDirectoryRoles=Object.freeze(["Driver","Fleet Manager","Finance Manager","admin"]);
export const employeePageSizes=Object.freeze([15,30,50]);
export function employeeDirectoryPath(search="",after="0",status,membershipRole="",limit=15){
 if(!employeePageSizes.includes(limit)||!["",...employeeDirectoryRoles].includes(membershipRole))throw Error("Invalid employee filter.");
 const params=new URLSearchParams({limit:String(limit),after,search});
 if(membershipRole)params.set("membershipRole",membershipRole);
 if(status!==undefined){
  if(!membershipStatuses.includes(status))throw Error("Invalid membership status.");
  params.set("status",status);
 }
 return "/employees?"+params.toString();
}

// PostgreSQL count(*) is bigint: preserve exact decimal strings through the UI.
export function parseEmployeeSummary(value,organizationId){
 const keys=["organizationId","total",...membershipStatuses];
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==keys.length||
    !keys.every(k=>Object.hasOwn(value,k))||typeof organizationId!=="string"||
    !/^[1-9]\d{0,18}$/.test(organizationId)||BigInt(organizationId)>9223372036854775807n||
    value.organizationId!==organizationId||
    !keys.slice(1).every(k=>typeof value[k]==="string"&&/^(0|[1-9]\d{0,18})$/.test(value[k])&&BigInt(value[k])<=9223372036854775807n)||
    membershipStatuses.reduce((sum,k)=>sum+BigInt(value[k]),0n)!==BigInt(value.total))throw Error("Invalid employee summary.");
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}

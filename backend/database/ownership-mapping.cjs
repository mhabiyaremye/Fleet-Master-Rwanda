"use strict";
// A conservative single-legacy-owner mapping, not a membership grant or migration.
function validateMapping(snapshot, mapping) {
  const issues={};
  const flag=key=>{issues[key]=(issues[key]||0)+1;};
  const positive=v=>typeof v==="string"&&/^[1-9][0-9]*$/.test(v);
  const organizations=new Set(snapshot.organizations.map(r=>String(r.organization_id)));
  function index(rows,id,entries,label){
    const expected=new Set(rows.map(r=>String(r[id]))), result=new Map();
    if(!Array.isArray(entries)){flag(label+"InvalidList");return result;}
    for(const entry of entries){
      if(!entry||!positive(entry.id)||!positive(entry.organizationId)){flag(label+"InvalidEntry");continue;}
      if(!expected.has(entry.id)){flag(label+"UnknownRecord");continue;}
      if(!organizations.has(entry.organizationId)){flag(label+"UnknownOrganization");continue;}
      if(result.has(entry.id)){flag(label+"Duplicate");continue;}
      result.set(entry.id,entry.organizationId);
    }
    for(const id of expected)if(!result.has(id))flag(label+"Missing");
    return result;
  }
  if(!mapping||mapping.version!==1||typeof mapping.reviewReference!=="string"||!mapping.reviewReference.trim()||mapping.reviewReference.length>200)flag("invalidReviewMetadata");
  const users=index(snapshot.users,"id",mapping?.users,"user");
  const vehicles=index(snapshot.vehicles,"vehicle_id",mapping?.vehicles,"vehicle");
  const employees=new Map(snapshot.users.filter(u=>u.employee_id!=null).map(u=>[u.employee_id,String(u.id)]));
  const same=(vehicleId,employeeId,key)=>{
    const a=vehicles.get(String(vehicleId)),b=users.get(employees.get(employeeId));
    if(!a||!b||a!==b)flag(key);
  };
  for(const v of snapshot.vehicles)if(v.assigned_driver_id!=null)same(v.vehicle_id,v.assigned_driver_id,"vehicleDriverConflict");
  for(const h of snapshot.assignments)same(h.vehicle_id,h.driver_employee_id,"assignmentConflict");
  for(const r of snapshot.maintenance)if(!vehicles.has(String(r.vehicle_id)))flag("maintenanceVehicleUnresolved");
  const proposals=new Map(snapshot.proposals.map(p=>[String(p.proposal_id),users.get(String(p.created_by))]));
  for(const p of snapshot.proposals)if(!proposals.get(String(p.proposal_id)))flag("proposalCreatorUnresolved");
  for(const i of snapshot.items){const a=proposals.get(String(i.proposal_id)),b=vehicles.get(String(i.vehicle_id));if(!a||!b||a!==b)flag("fuelItemConflict");}
  return {valid:Object.keys(issues).length===0,issues,counts:{users:users.size,vehicles:vehicles.size,organizations:organizations.size},ownershipVerified:false,writeAuthorized:false};
}
module.exports={validateMapping};

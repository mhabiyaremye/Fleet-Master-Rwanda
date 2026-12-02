// Only supported views appear here. Add new entries when their frontend module is ready.
export const fleetNavigationGroups = [
  { id:"operations", label:"Operations", items:[
    { id:"overview", icon:"overview", label:"Overview" },
    { id:"trips", icon:"route", label:"Trips" },
    { id:"communications", icon:"mail", label:"Communications" },
  ] },
  { id:"resources", label:"Fleet resources", items:[
    { id:"vehicles", icon:"vehicle", label:"Vehicles" },
    { id:"drivers", icon:"users", label:"Drivers" },
    { id:"documents", icon:"details", label:"Documents" },
    { id:"add-vehicle", icon:"add", label:"Add Vehicle" },
    { id:"maintenance", icon:"maintenance", label:"Maintenance" },
  ] },
  { id:"financial", label:"Financial operations", items:[
    { id:"fuel-planning", icon:"fuel", label:"Fuel Planning" },
    { id:"financial-requests", icon:"wallet", label:"Financial Requests" },
  ] },
];

export function fleetSectionLabel(id) {
  return fleetNavigationGroups.flatMap(group => group.items).find(item => item.id === id)?.label ?? "Fleet operations";
}

export function describeVehicleStatus(status) {
  switch (status) {
    case "available": return { label: "Available", variant: "success" };
    case "in use": return { label: "In Use", variant: "info" };
    case "maintenance": return { label: "Maintenance", variant: "warning" };
    case "out of service": return { label: "Out of Service", variant: "danger" };
    default: return { label: "Unknown", variant: "neutral" };
  }
}

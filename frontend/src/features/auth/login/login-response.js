/** Only navigate to implemented dashboards after a valid success response. */
export function resolveLoginDestination(data) {
  if (data?.success !== true || typeof data.token !== "string" || !data.token.trim()) return null;
  if (data.role === "admin") return "/admin";
  if (data.role === "Fleet Manager") return "/fleet-manager";
  if (data.role === "Driver") return "/driver";
  if (data.role === "Finance Manager") return "/finance-manager";
  return null;
}

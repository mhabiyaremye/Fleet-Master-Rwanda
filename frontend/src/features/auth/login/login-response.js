/** Only navigate to implemented dashboards after a valid success response. */
export function resolveLoginDestination(data) {
  if (data?.success !== true || typeof data.token !== "string" || !data.token.trim()) return null;
  if (data.role === "admin") return "/admin";
  if (data.role === "Fleet Manager") return "/fleet-manager";
  if (data.role === "Driver") return "/driver";
  if (data.role === "Finance Manager") return "/finance-manager";
  return null;
}
export function resolveLoginErrorMessage(status) {
  if (status === 429) {
    return "Too many sign-in attempts. Please wait before trying again.";
  }
  if (status === 401) {
    return "Unable to sign in. Check your credentials and account access.";
  }
  return "Unable to sign in right now. Please try again.";
}
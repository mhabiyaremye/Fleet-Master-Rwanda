/** Only navigate to implemented dashboards after a valid success response. */
export function resolveLoginDestination(data) {
  if (data?.success !== true || typeof data.token !== "string" || !data.token.trim()) return null;
  if (data.role === "admin") return "/admin";
  if (data.role === "Fleet Manager") return "/fleet-manager";
  if (data.role === "Driver") return "/driver";
  if (data.role === "Finance Manager") return "/finance-manager";
  return null;
}
export function resolveLoginErrorMessage(status,retryAfter) {
  if (status === 429) {
    if(Number.isInteger(retryAfter) && retryAfter >=1 && retryAfter <= 300){
      const unit = retryAfter == 1 ? "second" : "seconds";
      return `Too many sign-in attempts. Please wait ${retryAfter} ${unit} before trying again.`;
    }
    return "Too many sign-in attempts. Please wait before trying again.";
  }
  if (status === 401) {
    return "Unable to sign in. Check your credentials and account access.";
  }
  return "Unable to sign in right now. Please try again.";
}
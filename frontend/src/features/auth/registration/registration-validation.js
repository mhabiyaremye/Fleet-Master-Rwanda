export function validateRegistration(fields) {
  if (!fields.firstname.trim() || !fields.lastname.trim() || !fields.employeeId.trim() || !fields.email.trim()) return "Complete all required fields.";
  if (!["Male", "Female"].includes(fields.gender)) return "Select a gender.";
  if (fields.password.length < 12) return "Password must be at least 12 characters.";
  if (new TextEncoder().encode(fields.password).length > 72) return "Password exceeds the supported 72-byte limit.";
  if (fields.password !== fields.confirmation) return "Passwords do not match.";
  return "";
}

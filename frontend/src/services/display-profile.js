const roles = new Map([["admin", "Administrator"], ["Fleet Manager", "Fleet Manager"], ["Finance Manager", "Finance Manager"], ["Driver", "Driver"]]);

// Profile data is display-only. Server authorization remains authoritative.
export function readDisplayProfile(data) {
  if (data?.success !== true || !data.profile || typeof data.profile !== "object") return null;
  const { firstname, lastname, role } = data.profile;
  if (!roles.has(role)) return null;
  if (![firstname, lastname].every(value => value == null || typeof value === "string")) return null;
  const name = [firstname, lastname].map(value => value?.trim()).filter(Boolean).join(" ");
  return { name: name || "Name not recorded", role: roles.get(role) };
}

/** Attempt revocation, then remove only the app's local session keys. */
export async function endSession({ request, storage }) {
  const token = storage.getItem("token");
  let confirmed = !token;
  try {
    if (token) {
      const response = await request("/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      confirmed = response.status === 204;
    }
  } catch {
    confirmed = false;
  } finally {
    storage.removeItem("token");
    storage.removeItem("role");
  }
  return { confirmed };
}

/** A stale response must not remove credentials belonging to a newer login. */
export function expireRejectedSession({ status, authorization, path, storage }) {
  if (status !== 401 || path === "/logout" ||
      typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return false;
  const token = authorization.slice(7);
  if (!token || storage.getItem("token") !== token) return false;
  storage.removeItem("token");
  storage.removeItem("role");
  return true;
}

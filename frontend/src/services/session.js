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


import { expireRejectedSession } from "./session.js";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/+$/, "");

export async function apiFetch(endpoint, options = {}) {
  const path = endpoint.startsWith("/")
    ? endpoint
    : `/${endpoint}`;

  const response = await fetch(`${API_BASE_URL}${path}`, options);
  // Only authenticated requests can invalidate a session. Public login
  // failures and explicit logout have their own feedback paths.
  if (response.status === 401 && path !== "/logout") {
    const authorization = new Headers(options.headers).get("Authorization");
    if (authorization && expireRejectedSession({
      status: response.status, authorization, path, storage: sessionStorage,
    })) {
      window.location.replace("/login?session=expired");
    }
  }
  return response;
}

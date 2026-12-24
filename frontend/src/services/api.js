
import { expireRejectedSession } from "./session.js";
import {candidateUiRequested} from "./candidate-ui-session.js";

export const tenantMode = import.meta.env.VITE_TENANT_ONLY_MODE === "true";
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/+$/, "");

export async function apiFetch(endpoint, options = {}) {
  if(candidateUiRequested)throw Error("Legacy transport is disabled in the secure authentication profile.");
  const path = endpoint.startsWith("/")
    ? endpoint
    : `/${endpoint}`;

  const mapped = tenantMode ? ({"/login":"/api/tenant/auth/login","/auth/me":"/api/tenant/auth/me","/logout":"/api/tenant/auth/logout"})[path] || path : path;
  const response = await fetch(`${API_BASE_URL}${mapped}`, options);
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

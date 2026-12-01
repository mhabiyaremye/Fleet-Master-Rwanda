import { useEffect, useState } from "react";
import Icon from "./Icon.jsx";
import { apiFetch } from "../../services/api.js";
import { readDisplayProfile } from "../../services/display-profile.js";

export default function DashboardProfile() {
  const [profile, setProfile] = useState(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let mounted = true;
    async function load() {
      try {
        const token = sessionStorage.getItem("token");
        if (!token) throw new Error("Session unavailable");
        const response = await apiFetch("/auth/me", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Profile unavailable");
        const identity = readDisplayProfile(await response.json());
        if (!identity) throw new Error("Invalid profile");
        if (mounted && !controller.signal.aborted && sessionStorage.getItem("token") === token) {
          setProfile(identity);
        }
      } catch {
        if (mounted) setUnavailable(true);
      } finally {
        clearTimeout(timer);
      }
    }
    load();
    return () => { mounted = false; clearTimeout(timer); controller.abort(); };
  }, []);

  return <div className="fmr-dashboard__profile" aria-label="Signed-in employee" role="status">
    <span className="fmr-dashboard__avatar"><Icon name="user" /></span>
    <div className="fmr-dashboard__profile-text">
      <span className="fmr-dashboard__profile-name">{profile?.name || (unavailable ? "Profile unavailable" : "Loading profile…")}</span>
      <span className="fmr-dashboard__profile-role">{profile?.role || "Account profile"}</span>
    </div>
  </div>;
}

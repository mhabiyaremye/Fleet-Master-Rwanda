import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../../services/api.js";
import { endSession } from "../../services/session.js";
import Button from "./Button.jsx";
import Alert from "./Alert.jsx";
import "./LogoutButton.css";

export default function LogoutButton({ disabled = false }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const navigate = useNavigate();

  async function handleLogout() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const { confirmed } = await endSession({ request: apiFetch, storage: sessionStorage });
      navigate("/login", { replace: true, state: { logoutUnconfirmed: !confirmed } });
    } catch {
      setError("Unable to clear this browser session. Retry or close this browser tab.");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="fmr-logout">
      <Button variant="secondary" icon="logout" disabled={disabled} loading={pending} loadingLabel="Signing out…" onClick={handleLogout}>Log out</Button>
      <Alert variant="error">{error}</Alert>
    </div>
  );
}

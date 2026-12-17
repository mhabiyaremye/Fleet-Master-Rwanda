import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { apiFetch, tenantMode } from "../../../services/api.js";
import AuthLayout from "../../../shared/layouts/AuthLayout.jsx";
import Input from "../../../shared/components/Input.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Feedback from "../../../shared/components/Feedback.jsx";
import { resolveLoginDestination } from "./login-response.js";
import "./login.css";
import {useInvitedRegistrationAvailability} from "../registration/invited-registration-availability.js";
import {useEmailVerificationAvailability} from "../registration/email-verification-availability.js";

export default function Login() {
  const [organizationId,setOrganizationId]=useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const requestRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const invitedRegistrationAvailable=useInvitedRegistrationAvailability();
  const verificationAvailable=useEmailVerificationAvailability();

  useEffect(() => () => { requestRef.current?.abort(); }, []);

  async function handleLogin(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setMessage("");
    const controller = new AbortController();
    requestRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      sessionStorage.removeItem("token");
      sessionStorage.removeItem("role");
      const response = await apiFetch("/login", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...(tenantMode?{organizationId}: {}) }),
      });
      const data = await response.json();
      if (controller.signal.aborted) throw new Error("Sign-in interrupted");
      if (!response.ok || data?.success !== true) {
        setMessage(response.status === 401
          ? "Unable to sign in. Check your credentials and account access."
          : "Unable to sign in right now. Please try again.");
        return;
      }
      const destination = resolveLoginDestination(data);
      if (!destination) {
        setMessage("No supported workspace is available for this account. Contact your administrator.");
        return;
      }
      try {
        sessionStorage.setItem("token", data.token);
        sessionStorage.setItem("role", data.role);
      } catch {
        sessionStorage.removeItem("token");
        sessionStorage.removeItem("role");
        throw new Error("Session storage unavailable");
      }
      navigate(destination, { replace: true });
    } catch {
      setMessage(controller.signal.aborted
        ? "The sign-in request was interrupted or timed out. Please try again."
        : "Unable to complete sign in. Please try again.");
    } finally {
      clearTimeout(timer);
      if (requestRef.current === controller) requestRef.current = null;
      setPassword("");
      setVisible(false);
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <AuthLayout title="Welcome back" description="Sign in with your employee account to access your workspace."
      footer={tenantMode ? (invitedRegistrationAvailable?<><Link to="/create-account">Register with an invitation</Link> {verificationAvailable&&<> · <Link to="/verify-account">Verify your account</Link></>} · Need your organization ID? Contact your administrator.</>:<>Need an account or your organization ID? Contact your administrator.</>) : <>Don't have an account? <Link to="/create-account">Create an account</Link></>}>
      {new URLSearchParams(location.search).get("session") === "expired" && (
        <Alert variant="warning" title="Session no longer available">Please sign in again. If you were saving changes, check the relevant records before repeating the operation.</Alert>
      )}
      {location.state?.logoutUnconfirmed === true && (
        <Alert variant="warning" title="Signed out of this browser">Server session revocation could not be confirmed. If you suspect another person has your session token, contact your administrator.</Alert>
      )}
      <form className="fmr-login-form tw:min-w-0" onSubmit={handleLogin}>
        {tenantMode&&<Input label="Organization ID" name="organizationId" placeholder="Organization ID" labelIcon="identity" inputMode="numeric" pattern="[1-9][0-9]{0,18}" required value={organizationId} disabled={pending} onChange={e=>setOrganizationId(e.target.value)}/>}
        <Input labelIcon="mail" label="Employee email" name="email" type="email" autoComplete="username" placeholder="name@company.com"
          required value={email} disabled={pending} onChange={(event) => setEmail(event.target.value)} />
        <Input labelIcon="lock" label="Password" name="password" placeholder="Enter your password" type={visible ? "text" : "password"}
          autoComplete="current-password" required value={password} disabled={pending}
          onChange={(event) => setPassword(event.target.value)} />
        <div className="fmr-login-options">
          <Button variant="ghost" size="sm" icon={visible ? "eye-off" : "eye"} aria-pressed={visible} onClick={() => setVisible((value) => !value)}
            disabled={pending}>{visible ? "Hide password" : "Show password"}</Button>
          <Button variant="ghost" size="sm" aria-controls="password-recovery" aria-expanded={recoveryOpen} onClick={() => setRecoveryOpen(open => !open)}>Forgot password?</Button>
        </div>
        <Feedback variant="error" title="Sign-in unsuccessful" message={message} clear={setMessage} duration={12000} />
        <Button icon="shield" type="submit" size="lg" loading={pending} loadingLabel="Signing in…">Sign in</Button>
      </form>
      <section id="password-recovery" className="fmr-login-recovery" hidden={!recoveryOpen}>
        <h2>Password recovery</h2>
        <p>Contact your organization administrator for help resetting your password. Self-service reset is not available yet.</p>
      </section>
    </AuthLayout>
  );
}

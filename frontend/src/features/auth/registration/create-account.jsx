import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../../../services/api.js";
import AuthLayout from "../../../shared/layouts/AuthLayout.jsx";
import Input from "../../../shared/components/Input.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import { validateRegistration } from "./registration-validation.js";
import "./create-account.css";

const initialFields = { firstname: "", lastname: "", employeeId: "", gender: "", email: "", password: "", confirmation: "" };

export default function CreateAccount() {
  const [fields, setFields] = useState(initialFields);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const inFlight = useRef(false);
  function change(event) {
    const { name, value } = event.target;
    setFields((previous) => ({ ...previous, [name]: value }));
  }
  async function handleRegister(event) {
    event.preventDefault();
    if (inFlight.current || success) return;
    setError("");
    const validation = validateRegistration(fields);
    if (validation) { setError(validation); return; }
    inFlight.current = true;
    setPending(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const { firstname, lastname, employeeId, gender, email, password } = fields;
      const response = await apiFetch("/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ firstname: firstname.trim(), lastname: lastname.trim(), employeeId: employeeId.trim(), gender, email: email.trim(), password }),
      });
      const data = await response.json();
      if (!response.ok || data?.success !== true) {
        setError("Unable to create your account. Check your details or contact your administrator.");
        return;
      }
      setSuccess(true);
      setFields(initialFields);
    } catch {
      setError("Unable to confirm registration. Your request may have been received. Contact your administrator before retrying.");
    } finally {
      clearTimeout(timeout);
      setFields((previous) => ({ ...previous, password: "", confirmation: "" }));
      inFlight.current = false;
      setPending(false);
    }
  }
  const fieldProps = (name) => ({ name, value: fields[name], onChange: change, required: true, disabled: pending });
  return (
    <AuthLayout mode="register" title="Create your account" description="Enter your employee details. An administrator must approve your account before you can sign in."
      footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
      <Alert variant="success">{success ? "Your registration has been submitted. An administrator must approve your account before you can sign in." : ""}</Alert>
      {!success && (
        <form className="fmr-registration-form" onSubmit={handleRegister}>
          <h2 className="fmr-registration-section-title"><Icon name="identity" /> Employee information</h2>
          <div className="fmr-registration-names">
            <Input {...fieldProps("firstname")} labelIcon="user" label="First name" autoComplete="given-name" />
            <Input {...fieldProps("lastname")} labelIcon="user" label="Last name" autoComplete="family-name" />
          </div>
          <Input {...fieldProps("employeeId")} labelIcon="identity" label="Employee ID" />
          <fieldset className="fmr-registration-gender" disabled={pending}>
            <legend><span className="fmr-registration-gender__legend"><Icon name="user" /><span>Gender (required)</span></span></legend>
            {["Male", "Female"].map((gender) => (
              <label key={gender}><input type="radio" name="gender" value={gender} checked={fields.gender === gender} onChange={change} required /> {gender}</label>
            ))}
          </fieldset>
          <h2 className="fmr-registration-section-title fmr-registration-section-title--credentials"><Icon name="lock" /> Sign-in details</h2>
          <Input {...fieldProps("email")} labelIcon="mail" label="Employee email" type="email" autoComplete="email" />
          <Input {...fieldProps("password")} labelIcon="lock" label="Password" type="password" autoComplete="new-password" minLength={12} hint="Use at least 12 characters and no more than 72 UTF-8 bytes." />
          <Input {...fieldProps("confirmation")} labelIcon="lock" label="Confirm password" type="password" autoComplete="new-password" minLength={12} />
          <Alert variant="error">{error}</Alert>
          <Button icon="user" size="lg" type="submit" loading={pending} loadingLabel="Submitting…">Request account</Button>
        </form>
      )}
    </AuthLayout>
  );
}

import { useId } from "react";
import Icon from "../components/Icon.jsx";
import FleetMasterLogo from "../branding/FleetMasterLogo.jsx";
import "./AuthLayout.css";

/** Shared public authentication shell. All forms and account logic remain in their features. */
export default function AuthLayout({ title, description, children, footer, mode = "login" }) {
  const titleId = useId();
  return (
    <main className={mode === "login" ? "fmr-auth-layout fmr-auth-layout--login" : "fmr-auth-layout"} aria-labelledby={titleId}>
      <header className="fmr-auth-brand">
        <div className="fmr-auth-brand__identity">
          <FleetMasterLogo className="fmr-auth-brand__mark" />
          <div>
            <strong>Fleet Master Rwanda</strong>
            <span>Fleet management system</span>
            {mode === "login" && <p className="fmr-auth-brand__description">One workspace for your fleet, employees and daily operations.</p>}
          </div>
        </div>
      </header>
      <div className="fmr-auth-main">
        <section className="fmr-auth-panel" aria-labelledby={titleId}>
          <div className="fmr-auth-panel__context"><span className="fmr-auth-panel__symbol"><Icon name={mode === "register" ? "user" : "shield"} /></span><span>{mode === "register" ? "Employee registration" : "Employee access"}</span></div>
          <header className="fmr-auth-panel__header">
            <h1 id={titleId}>{title}</h1>
            {description && <p>{description}</p>}
          </header>
          {children}
          {footer && <div className="fmr-auth-panel__footer">{footer}</div>}
        </section>
      </div>
    </main>
  );
}

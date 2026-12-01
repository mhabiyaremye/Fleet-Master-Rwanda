import { useId } from "react";
import Icon from "../components/Icon.jsx";
import FleetIllustration from "./FleetIllustration.jsx";
import "./AuthLayout.css";

/** Shared presentation for public authentication pages. No API or session logic. */
export default function AuthLayout({ title, description, children, footer }) {
  const titleId = useId();

  return (
    <main className="fmr-auth-layout" aria-labelledby={titleId}>
      <aside className="fmr-auth-brand" aria-label="About Fleet Master Rwanda">
        <div className="fmr-auth-brand__identity">
          <span className="fmr-auth-brand__mark" aria-hidden="true">FMR</span>
          <span>Fleet Master Rwanda</span>
        </div>
        <div className="fmr-auth-brand__content">
          <p className="fmr-auth-brand__headline">Fleet management for businesses and organizations.</p>
          <p className="fmr-auth-brand__description">
            Keep track of your vehicles, manage driver assignments, record maintenance and prepare fuel budgets in one system.
          </p>
        </div>
        <FleetIllustration />
        <ul className="fmr-auth-brand__features">
          <li><Icon name="vehicle" />Vehicle records</li>
          <li><Icon name="users" />Driver assignments</li>
          <li><Icon name="maintenance" />Maintenance</li>
          <li><Icon name="fuel" />Fuel budgets</li>
        </ul>
      </aside>
      <div className="fmr-auth-main">
        <section className="fmr-auth-panel">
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

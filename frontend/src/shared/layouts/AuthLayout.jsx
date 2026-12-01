import { useId } from "react";
import FleetPhoto from "./FleetPhoto.jsx";
import AuthFeaturePreview from "./AuthFeaturePreview.jsx";
import "./AuthLayout.css";

/** Shared presentation for public authentication pages. No API or session logic. */
export default function AuthLayout({ title, description, children, footer }) {
  const titleId = useId();

  return (
    <main className="fmr-auth-layout" aria-labelledby={titleId}>
      <aside className="fmr-auth-brand" aria-label="About Fleet Master Rwanda">
        <FleetPhoto />
        <div className="fmr-auth-hero__overlay" aria-hidden="true" />
        <div className="fmr-auth-brand__identity">
          <span className="fmr-auth-brand__mark" aria-hidden="true">FMR</span>
          <span>Fleet Master Rwanda</span>
        </div>
        <div className="fmr-auth-brand__content">
          <p className="fmr-auth-brand__headline">Fleet operations,<br />in one place.</p>
          <p className="fmr-auth-brand__description">
            Manage your vehicles, driver assignments, maintenance records and fuel budgets.
          </p>
          <AuthFeaturePreview />
          <p className="fmr-auth-hero__credit"><a href="https://www.pexels.com/photo/time-lapse-photo-of-cars-in-asphalt-road-3717291/" target="_blank" rel="noopener noreferrer">Photography: Ruiyang Zhang / Pexels</a></p>
        </div>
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

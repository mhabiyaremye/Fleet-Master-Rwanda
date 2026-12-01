import { useId } from "react";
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
          <p className="fmr-auth-brand__eyebrow">Fleet operations workspace</p>
          <p className="fmr-auth-brand__headline">Manage your fleet with confidence.</p>
          <p className="fmr-auth-brand__description">
            Organize vehicle assignments, maintenance and fuel planning in one workspace.
          </p>
          <ul className="fmr-auth-brand__features">
            <li>Vehicle management</li>
            <li>Maintenance oversight</li>
            <li>Operational visibility</li>
          </ul>
        </div>
        <p className="fmr-auth-brand__footer">Fleet Master Rwanda</p>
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

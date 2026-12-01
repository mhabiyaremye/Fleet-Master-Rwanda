import { useId, useState } from "react";
import Icon from "../components/Icon.jsx";
import AuthFeaturePreview from "./AuthFeaturePreview.jsx";
import "./AuthLayout.css";

/** Shared public authentication shell. All forms and account logic remain in their features. */
export default function AuthLayout({ title, description, children, footer, mode = "login" }) {
  const titleId = useId();
  const exploreId = useId();
  const [exploreOpen, setExploreOpen] = useState(false);
  return (
    <main className="fmr-auth-layout" aria-labelledby={titleId}>
      <header className="fmr-auth-brand">
        <div className="fmr-auth-brand__identity">
          <span className="fmr-auth-brand__mark"><Icon name="route" /></span>
          <div><strong>Fleet Master Rwanda</strong><span>Fleet operations platform</span></div>
        </div>
        <div className="fmr-auth-brand__content">
          <p className="fmr-auth-brand__headline">Every vehicle.<br /> Every operation.</p>
          <p className="fmr-auth-brand__description">Manage vehicle records, driver assignments, maintenance and fuel budgets from your fleet workspace.</p>
          <p className="fmr-auth-brand__gps"><Icon name="location" /><span>Live GPS tracking <small>Planned integration</small></span></p>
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
      <aside className="fmr-auth-explore" aria-label="About Fleet Master Rwanda">
        <button className="fmr-auth-explore__toggle" type="button" aria-expanded={exploreOpen} aria-controls={exploreId} onClick={() => setExploreOpen(open => !open)}>
          <Icon name="overview" /><span><strong>Explore Fleet Master Rwanda</strong><small>Fleet tools and planned GPS tracking</small></span><span className="fmr-auth-explore__indicator" aria-hidden="true">{exploreOpen ? "−" : "+"}</span>
        </button>
        <div id={exploreId} className="fmr-auth-explore__content" data-expanded={exploreOpen}>
          <AuthFeaturePreview />
          <div className="fmr-auth-access-note"><Icon name="shield" /><p>Employee accounts require administrator approval. Workspace access depends on your assigned role.</p></div>
        </div>
      </aside>
    </main>
  );
}

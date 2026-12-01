import LogoutButton from "../components/LogoutButton.jsx";
import DashboardProfile from "../components/DashboardProfile.jsx";
import { PRODUCT_OWNERSHIP } from "../config/ownership.js";
import "./DashboardLayout.css";

/** Shared workspace shell. Authorization remains owned by ProtectedRoute and the API. */
export default function DashboardLayout({ title, navigation, children, className = "", busy = false }) {
  return <div className={["fmr-dashboard", className].filter(Boolean).join(" ")}>
    <a className="fmr-dashboard__skip" href="#dashboard-main">Skip to main content</a>
    <header className="fmr-dashboard__header">
      <div className="fmr-dashboard__identity">
        <span className="fmr-dashboard__brand" aria-hidden="true">FMR</span>
        <div className="fmr-dashboard__titles">
          <span className="fmr-dashboard__product">{PRODUCT_OWNERSHIP.product}</span>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="fmr-dashboard__account">
        <DashboardProfile />
        <LogoutButton disabled={busy} />
      </div>
    </header>
    <div className="fmr-dashboard__layout">
      <aside className="fmr-dashboard__sidebar" aria-label="Workspace sections">
        <p className="fmr-dashboard__sidebar-label" aria-hidden="true">Workspace</p>
        {navigation}
      </aside>
      <main id="dashboard-main" className="fmr-dashboard__main" tabIndex={-1}>{children}</main>
    </div>
  </div>;
}

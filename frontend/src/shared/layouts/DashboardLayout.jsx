import { useState, useSyncExternalStore, useId } from "react";
import Button from "../components/Button.jsx";
import Dialog from "../components/Dialog.jsx";
import LogoutButton from "../components/LogoutButton.jsx";
import DashboardProfile from "../components/DashboardProfile.jsx";
import FleetMasterLogo from "../branding/FleetMasterLogo.jsx";
import { PRODUCT_OWNERSHIP } from "../config/ownership.js";
import "./DashboardLayout.css";

// Shared compact workspace navigation for all dashboard roles.
const compactQuery = "(max-width:1023px)";
function subscribeCompact(callback) {
  const query = window.matchMedia(compactQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}
const getCompact = () => window.matchMedia(compactQuery).matches;
const serverCompact = () => false;

function MobileNavigation({ navigation, currentSection }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <aside className="fmr-dashboard__mobile-navigation" aria-label="Workspace menu">
    <Button variant="secondary" icon="menu" className="fmr-dashboard__menu-toggle" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}>Menu</Button>
    <span className="fmr-dashboard__mobile-section">{currentSection}</span>
    {open && <Dialog title="Workspace menu" className="fmr-workspace-drawer" onClose={close}>
      {navigation(close)}
    </Dialog>}
  </aside>;
}

function WorkspaceNavigation({ navigation, currentSection, collapsed, onToggle }) {
  const compact = useSyncExternalStore(subscribeCompact, getCompact, serverCompact);
  const navId = useId();
  if (compact) return <MobileNavigation navigation={navigation} currentSection={currentSection} />;
  return <aside className="fmr-dashboard__sidebar" aria-label="Workspace sections">
    <div className="fmr-dashboard__sidebar-inner">
      <Button variant="secondary" icon="menu" className="fmr-dashboard__sidebar-toggle"
        aria-label={collapsed ? "Expand navigation" : "Collapse navigation"} title={collapsed ? "Expand navigation" : "Collapse navigation"}
        aria-expanded={!collapsed} aria-controls={navId} onClick={onToggle}>{collapsed ? "Expand" : "Collapse"}</Button>
      <div id={navId} className="fmr-dashboard__sidebar-nav">{navigation(() => {})}</div>
    </div>
  </aside>;
}

/** Shared workspace shell. Authorization remains owned by ProtectedRoute and the API. */
export default function DashboardLayout({ title, navigation, children, className = "", busy = false, currentSection, workspaceLabel = "Fleet operations", account }) {
  const [collapsed, setCollapsed] = useState(false);
  const workspace = typeof navigation === "function";
  return <div className={["fmr-dashboard", workspace && "fmr-dashboard--workspace", className].filter(Boolean).join(" ")} data-sidebar-collapsed={workspace ? collapsed : undefined}>
    <a className="fmr-dashboard__skip" href="#dashboard-main">Skip to main content</a>
    <header className="fmr-dashboard__header">
      <div className="fmr-dashboard__identity">
        <span className="fmr-dashboard__brand" aria-hidden="true"><FleetMasterLogo className="fmr-dashboard__brand-mark" /></span>
        <div className="fmr-dashboard__titles">
          <span className="fmr-dashboard__product">{PRODUCT_OWNERSHIP.product}</span>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="fmr-dashboard__account">
        {account??<><DashboardProfile /><LogoutButton disabled={busy} /></>}
      </div>
    </header>
    <div className="fmr-dashboard__layout">
      {workspace ? <WorkspaceNavigation navigation={navigation} currentSection={currentSection} collapsed={collapsed} onToggle={() => setCollapsed(value => !value)} /> :
        <aside className="fmr-dashboard__sidebar" aria-label="Workspace sections">
          <p className="fmr-dashboard__sidebar-label" aria-hidden="true">Workspace</p>
          {navigation}
        </aside>}
      <main id="dashboard-main" className="fmr-dashboard__main" tabIndex={-1}>
        {workspace && <nav className="fmr-dashboard__breadcrumb" aria-label="Workspace location"><span>{workspaceLabel}</span><span aria-hidden="true">/</span><strong aria-current="location">{currentSection}</strong></nav>}
        {children}
      </main>
    </div>
  </div>;
}

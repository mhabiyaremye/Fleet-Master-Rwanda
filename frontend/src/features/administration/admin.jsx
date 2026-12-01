import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../services/api.js";
import LogoutButton from "../../shared/components/LogoutButton.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import { AccountOverview, AccountList, AccountConfirmation } from "./AccountViews.jsx";
import { accountLists, readAccountList, accountOperation, readAccountMutation } from "./account-management.js";
import "./admin.css";

const navigation = [["overview", "Overview"], ["pending", "Pending users"], ["approved", "Approved accounts"], ["deactivated", "Deactivated accounts"]];

export default function AdminDashboard() {
  const [section, setSection] = useState("pending");
  const [accounts, setAccounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [confirmation, setConfirmation] = useState(null);
  const [approvalRole, setApprovalRole] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState("");
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 15000);
    async function retrieve() {
      try {
        const token = sessionStorage.getItem("token");
        if (!token) throw new Error("Session unavailable");
        const results = await Promise.all(Object.entries(accountLists).map(async ([status, path]) => {
          const response = await apiFetch(path, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
          return [status, await readAccountList(response, status)];
        }));
        if (active) setAccounts(Object.fromEntries(results));
      } catch {
        if (active) setLoadError("Unable to load account records. Retry or sign in again.");
        controller.abort();
      } finally {
        clearTimeout(timer);
        if (active) setLoading(false);
      }
    }
    void retrieve();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [revision]);

  function refresh() {
    setAccounts(null);
    setLoadError("");
    setLoading(true);
    setRevision(value => value + 1);
  }
  function changeSection(next) {
    setSection(next);
    setQuery("");
    setRole("all");
  }
  function openAction(action, user) {
    if (loading || inFlight.current || !accounts) return;
    setApprovalRole("");
    setConfirmation({ action, user });
    setMessage("");
    setSuccess("");
  }
  function closeAction() {
    if (!inFlight.current) setConfirmation(null);
  }
  async function confirmAction() {
    if (inFlight.current || loading || !confirmation || !accounts) return;
    const { action, user } = confirmation;
    const operation = accountOperation(action, user, approvalRole);
    if (!operation) return;
    inFlight.current = true;
    setSaving(true);
    setMessage("");
    setSuccess("");
    try {
      const token = sessionStorage.getItem("token");
      if (!token) throw new Error("Session unavailable");
      const response = await apiFetch(operation.endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(operation.body), signal: AbortSignal.timeout(20000),
      });
      await readAccountMutation(response);
      setSuccess(operation.success);
    } catch {
      setMessage("The account operation could not be confirmed. Review the refreshed account status before trying again.");
    } finally {
      setConfirmation(null);
      refresh();
      inFlight.current = false;
      setSaving(false);
    }
  }
  const busy = saving || loading;
  const heading = section === "pending" ? "Pending Account Requests" : section === "approved" ? "Approved accounts" : section === "deactivated" ? "Deactivated accounts" : "Account overview";

  return <div className="admin-dashboard fmr-admin">
    <header className="admin-header">
      <div className="fmr-admin__brand"><h1>FMR</h1><span>Administrator Dashboard</span></div>
      <LogoutButton disabled={saving} />
    </header>
    <div className="admin-lay-out">
      <nav className="admin-sidebar" aria-label="Administrator navigation">
        {navigation.map(([value, label]) => <button key={value} type="button" aria-current={section === value ? "page" : undefined} disabled={saving} onClick={() => changeSection(value)}>{label}</button>)}
      </nav>
      <main className="admin-main">
        <div className="fmr-admin__toolbar"><p>Manage employee access and account permissions.</p><Button variant="secondary" loading={loading} loadingLabel="Refreshing…" disabled={saving} onClick={refresh}>Refresh accounts</Button></div>
        <Alert variant="success">{success}</Alert>
        <Alert variant="error">{message}</Alert>
        <Alert variant="error">{loadError}</Alert>
        {loading && <Alert variant="info">Loading account records…</Alert>}
        {section === "overview" ? <AccountOverview accounts={accounts} /> :
          accounts ? <AccountList status={section} users={accounts[section]} query={query} setQuery={setQuery} role={role} setRole={setRole} busy={busy} onAction={openAction} /> :
          <h2>{heading}</h2>}
        {confirmation && <AccountConfirmation confirmation={confirmation} role={approvalRole} setRole={setApprovalRole} busy={saving} onConfirm={confirmAction} onClose={closeAction} />}
      </main>
    </div>
  </div>;
}

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../services/api.js";
import DashboardLayout from "../../shared/layouts/DashboardLayout.jsx";
import DashboardNavigation from "../../shared/components/DashboardNavigation.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import Feedback from "../../shared/components/Feedback.jsx";
import { AccountOverview, AccountList, AccountConfirmation } from "./AccountViews.jsx";
import { accountLists, readAccountList, accountOperation, readAccountMutation } from "./account-management.js";
import "./admin.css";

const navigation = [{ id: "overview", icon: "overview", label: "Overview" }, { id: "pending", icon: "clock", label: "Pending users" }, { id: "approved", icon: "approved", label: "Approved accounts" }, { id: "deactivated", icon: "deactivated", label: "Deactivated accounts" }, {id:"rejected",icon:"close",label:"Rejected accounts"}];

export default function AdminDashboard() {
  const [section, setSection] = useState("overview");
  const [accounts, setAccounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [confirmation, setConfirmation] = useState(null);
  const [approvalRole, setApprovalRole] = useState("");
  const [deleteConfirmation,setDeleteConfirmation]=useState("");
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
  function changeSection(next, nextRole = "all") {
    setSection(next);
    setQuery("");
    setRole(next === "approved" ? nextRole : "all");
  }
  function openAction(action, user) {
    if (loading || inFlight.current || !accounts) return;
    setApprovalRole("");
    setDeleteConfirmation("");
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
    const operation = accountOperation(action, user, approvalRole,deleteConfirmation);
    if (!operation) return;
    inFlight.current = true;
    setSaving(true);
    setMessage("");
    setSuccess("");
    try {
      const token = sessionStorage.getItem("token");
      if (!token) throw new Error("Session unavailable");
      const response = await apiFetch(operation.endpoint, {
        method: operation.method || "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(operation.body), signal: AbortSignal.timeout(20000),
      });
      if(action==="delete"&&response.status===409){const result=await response.json();setMessage(result.code==="ACCOUNT_HAS_DEPENDENCIES"?"This account has protected operational records and cannot be deleted. Keep it deactivated or rejected.":"Account status changed. Review the refreshed directory.");return;}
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
  const heading = section === "pending" ? "Pending Account Requests" : section === "approved" ? "Approved accounts" : section === "deactivated" ? "Deactivated accounts" : section==="rejected"?"Rejected accounts":"Account overview";

  return <DashboardLayout title="Administrator Dashboard" className="admin-dashboard fmr-admin" busy={saving}
    workspaceLabel="Account administration" currentSection={navigation.find(item=>item.id===section)?.label||"Overview"}
    navigation={close=><DashboardNavigation items={navigation} active={section} onChange={id=>{changeSection(id);close();}} disabled={saving} label="Administrator navigation" />}>
        <div className="fmr-admin__toolbar"><p>Manage employee access and account permissions.</p><Button variant="secondary" icon="refresh" loading={loading} loadingLabel="Refreshing…" disabled={saving} onClick={refresh}>Refresh accounts</Button></div>
        <Feedback message={success} clear={setSuccess} title="Completed" />
        <Alert variant="error">{message}</Alert>
        <Alert variant="error">{loadError}</Alert>
        {loading && <Alert variant="info">Loading account records…</Alert>}
        {section === "overview" ? <AccountOverview accounts={accounts} loading={busy} onNavigate={changeSection} /> :
          accounts ? <AccountList status={section} users={accounts[section]} query={query} setQuery={setQuery} role={role} setRole={setRole} busy={busy} onAction={openAction} /> :
          <h2>{heading}</h2>}
        {confirmation && <AccountConfirmation confirmation={confirmation} role={approvalRole} setRole={setApprovalRole} deleteConfirmation={deleteConfirmation} setDeleteConfirmation={setDeleteConfirmation} busy={saving} onConfirm={confirmAction} onClose={closeAction} />}
  </DashboardLayout>;
}

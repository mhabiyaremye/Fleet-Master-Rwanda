import Card from "../../shared/components/Card.jsx";
import StatCard from "../../shared/components/StatCard.jsx";
import Input from "../../shared/components/Input.jsx";
import Select from "../../shared/components/Select.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import EmptyState from "../../shared/components/EmptyState.jsx";
import StatusBadge from "../../shared/components/StatusBadge.jsx";
import Dialog from "../../shared/components/Dialog.jsx";
import { accountRoles, filterAccounts, accountOperation } from "./account-management.js";

const tones = { pending: "warning", approved: "success", deactivated: "danger" };
const name = user => [user.firstname, user.lastname].filter(Boolean).join(" ") || "Employee";
const labels = { pending: "Pending Account Requests", approved: "Approved accounts", deactivated: "Deactivated accounts" };

export function AccountOverview({ accounts }) {
  const approved = accounts?.approved;
  const countRole = role => approved ? approved.filter(user => user.role === role).length : null;
  return <section className="fmr-admin__section" aria-label="Account overview">
    <h2>Account overview</h2>
    <div className="fmr-admin__stats">
      <StatCard icon="clock" label="Pending requests" value={accounts?.pending.length} variant="warning" />
      <StatCard icon="approved" label="Approved accounts" value={approved?.length} variant="success" />
      <StatCard icon="deactivated" label="Deactivated accounts" value={accounts?.deactivated.length} variant="danger" />
      {accountRoles.map(role => <StatCard key={role} icon={role === "Driver" ? "vehicle" : role === "Finance Manager" ? "wallet" : "shield"} label={role === "Driver" ? "Drivers" : role + "s"} value={countRole(role)} />)}
    </div>
  </section>;
}

export function AccountList({ status, users, query, setQuery, role, setRole, busy, onAction }) {
  const visible = filterAccounts(users, query, status === "pending" ? "all" : role);
  return <section className="fmr-admin__section">
    <h2>{labels[status]}</h2>
    <div className="fmr-admin__filters">
      <Input label="Search accounts" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, email or employee ID" />
      {status !== "pending" && <Select label="Role" value={role} onChange={event => setRole(event.target.value)}>
        <option value="all">All roles</option>
        {accountRoles.map(value => <option key={value} value={value}>{value}</option>)}
      </Select>}
    </div>
    <p className="fmr-admin__muted" role="status">{visible.length} of {users.length} accounts</p>
    {visible.length === 0 && <EmptyState title={users.length ? "No matching accounts" : "No accounts in this category"} description={users.length ? "Change your search or role filter." : "Accounts will appear here when their status changes."} />}
    <div className="fmr-admin__accounts">
      {visible.map(user => <Card key={user.employee_id} className="fmr-admin__account">
        <header className="fmr-admin__account-title">
          <span className="fmr-admin__avatar" aria-hidden="true">{name(user).split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase()}</span>
          <div className="fmr-admin__identity"><h3>{name(user)}</h3><p>{user.role || "Role not assigned"}</p></div>
        </header>
        <div className="fmr-admin__account-status"><StatusBadge variant={tones[status]}>{status.charAt(0).toUpperCase() + status.slice(1)}</StatusBadge></div>
        <dl className="fmr-admin__details">
          <div><dt>Employee ID</dt><dd>{user.employee_id}</dd></div>
          <div><dt>Email</dt><dd>{user.email}</dd></div>
          <div><dt>Gender</dt><dd>{user.gender || "Not recorded"}</dd></div>
        </dl>
        <div className="fmr-admin__actions">
          {status === "pending" && <><Button icon="check" variant="success" disabled={busy} onClick={() => onAction("approve", user)}>Approve</Button><Button icon="close" variant="danger" disabled={busy} onClick={() => onAction("reject", user)}>Reject</Button></>}
          {status === "approved" && <Button icon="deactivated" variant="outline" className="fmr-admin__deactivate" disabled={busy || user.role === "admin"} onClick={() => onAction("deactivate", user)}>Deactivate</Button>}
          {status === "deactivated" && <Button icon="approved" variant="success" disabled={busy} onClick={() => onAction("reactivate", user)}>Reactivate</Button>}
        </div>
      </Card>)}
    </div>
  </section>;
}

const warnings = {
  approve: "This grants the selected role to the employee. Verify their identity and authorization before confirming.",
  reject: "This rejects the pending request. The employee will not be able to sign in with this account.",
  deactivate: "This removes account access and revokes active login sessions. Existing vehicle assignments are not automatically removed by this operation.",
  reactivate: "This restores account access with the existing role. The employee must sign in again.",
};
export function AccountConfirmation({ confirmation, role, setRole, busy, onConfirm, onClose }) {
  const { action, user } = confirmation;
  const label = action.charAt(0).toUpperCase() + action.slice(1) + " account";
  return <Dialog title={label} busy={busy} onClose={onClose}>
    <p><strong>{name(user)}</strong> · {user.employee_id}</p>
    <Alert variant="warning">{warnings[action]}</Alert>
    <form className="fmr-admin__confirmation" onSubmit={event => { event.preventDefault(); onConfirm(); }}>
      {action === "approve" && <Select label="Account role" required value={role} disabled={busy} onChange={event => setRole(event.target.value)}>
        <option value="">Choose a role</option>
        {accountRoles.map(value => <option key={value} value={value}>{value}</option>)}
      </Select>}
      <div className="fmr-admin__actions">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={action === "reject" || action === "deactivate" ? "danger" : "success"} loading={busy} loadingLabel="Processing…" disabled={!accountOperation(action, user, role)}>Confirm {action}</Button>
      </div>
    </form>
  </Dialog>;
}

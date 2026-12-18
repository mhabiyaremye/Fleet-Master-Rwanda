import DataTable from "../../shared/components/DataTable.jsx";
import {useState} from "react";
import StatCard from "../../shared/components/StatCard.jsx";
import Input from "../../shared/components/Input.jsx";
import Select from "../../shared/components/Select.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import EmptyState from "../../shared/components/EmptyState.jsx";
import StatusBadge from "../../shared/components/StatusBadge.jsx";
import Dialog from "../../shared/components/Dialog.jsx";
import { accountRoles, filterAccounts, accountOperation } from "./account-management.js";

const tones = { pending: "warning", approved: "success", deactivated: "danger", rejected:"danger" };
const name = user => [user.firstname, user.lastname].filter(Boolean).join(" ") || "Employee";
const labels = { all: "All employees", pending: "Pending Account Requests", approved: "Approved accounts", deactivated: "Deactivated accounts", rejected:"Rejected accounts" };

const overviewStatuses = [
  { id:"pending", label:"Pending requests", icon:"clock", variant:"warning", description:"Awaiting an access decision.", action:"Review requests" },
  { id:"approved", label:"Approved accounts", icon:"approved", variant:"success", description:"Authorized to sign in.", action:"View approved" },
  { id:"deactivated", label:"Deactivated accounts", icon:"deactivated", variant:"danger", description:"Access currently suspended.", action:"View deactivated" },
  { id:"rejected", label:"Rejected accounts", icon:"close", variant:"neutral", description:"Access requests declined.", action:"View rejected" },
];
const roleLabels = { Driver:"Drivers", "Fleet Manager":"Fleet managers", "Finance Manager":"Finance managers" };
const roleIcons = { Driver:"vehicle", "Fleet Manager":"shield", "Finance Manager":"wallet" };

export function AccountOverview({ accounts, onNavigate, loading=false }) {
  const approved = accounts?.approved;
  const countRole = role => Array.isArray(approved) ? approved.filter(user => user.role === role).length : null;
  const complete = overviewStatuses.every(item => Array.isArray(accounts?.[item.id]));
  const total = complete ? overviewStatuses.reduce((sum,item)=>sum+accounts[item.id].length,0) : null;
  const unknownRoles = Array.isArray(approved) ? approved.filter(user => !accountRoles.includes(user.role)).length : null;
  const canNavigate = !loading && typeof onNavigate === "function";
  return <section className="fmr-admin__section fmr-admin__overview" aria-label="Account overview">
    <header className="fmr-admin__overview-header">
      <div><h2>Account overview</h2><p>Monitor employee access and review account requests.</p></div>
      <div className="fmr-admin__overview-total"><span>Managed accounts</span><strong data-overview-total>{total ?? "—"}</strong><small>Excludes administrator accounts</small><Button variant="secondary" size="sm" disabled={!canNavigate || !complete} onClick={()=>onNavigate("all")}>View all employees</Button></div>
    </header>
    <section className="fmr-admin__overview-panel" aria-labelledby="admin-account-status">
      <header><h3 id="admin-account-status">Account status</h3><p>Open a register to manage employees in that category.</p></header>
      <div className="fmr-admin__stats fmr-admin__status-grid">
        {overviewStatuses.map(item => <StatCard key={item.id} data-account-status={item.id} icon={item.icon} label={item.label} variant={item.variant}
          value={Array.isArray(accounts?.[item.id]) ? accounts[item.id].length : null}
          detail={<div className="fmr-admin__metric-detail"><span>{item.description}</span><Button variant="secondary" size="sm" disabled={!canNavigate || !Array.isArray(accounts?.[item.id])} onClick={()=>onNavigate(item.id)}>{item.action}</Button></div>} />)}
      </div>
    </section>
    <section className="fmr-admin__overview-panel" aria-labelledby="admin-role-breakdown">
      <header><h3 id="admin-role-breakdown">Approved employees by role</h3><p>Counts reflect approved accounts, not online sessions.</p></header>
      <div className="fmr-admin__stats fmr-admin__role-grid">
        {accountRoles.map(role => <StatCard key={role} data-account-role={role} icon={roleIcons[role]} label={roleLabels[role]} value={countRole(role)}
          detail={<div className="fmr-admin__metric-detail"><span>Approved {roleLabels[role].toLowerCase()}</span><Button variant="secondary" size="sm" disabled={!canNavigate || !Array.isArray(approved)} onClick={()=>onNavigate("approved",role)}>View {roleLabels[role].toLowerCase()}</Button></div>} />)}
      </div>
      {unknownRoles>0&&<Alert variant="warning">{unknownRoles} approved {unknownRoles===1?"account has":"accounts have"} a role outside the supported operational roles. Review the approved register.</Alert>}
    </section>
  </section>;
}

export function AccountList({ status, users, query, setQuery, role, setRole, busy, onAction }) {
  const [sort,setSort]=useState("name"),[detail,setDetail]=useState(null),[statusFilter,setStatusFilter]=useState("all");
  const eligible = status === "all" && statusFilter !== "all" ? users.filter(user=>user.status===statusFilter) : users;
  const visible = filterAccounts(eligible, query, status === "pending" ? "all" : role).slice().sort((a,b)=> (sort==="id"?a.employee_id.localeCompare(b.employee_id):name(a).localeCompare(name(b)))||a.employee_id.localeCompare(b.employee_id));
  const columns=[
    {id:"employee",label:"Employee",render:user=><div className="fmr-admin__row-identity"><strong>{name(user)}</strong><span>{user.email}</span></div>},
    {id:"id",label:"Employee ID",render:user=>user.employee_id},
    {id:"role",label:"Role",render:user=>user.role||"Not assigned"},
    {id:"status",label:"Status",render:user=> <StatusBadge variant={tones[user.status]}>{user.status.charAt(0).toUpperCase()+user.status.slice(1)}</StatusBadge>},
    {id:"actions",label:"Actions",render:user=><div className={`fmr-admin__row-actions${user.status==="deactivated"?" fmr-admin__row-actions--deactivated":""}`}>
      {user.status!=="deactivated"&&<Button variant="secondary" size="sm" onClick={()=>setDetail(user)}>Details</Button>}
      {user.status==="pending"&&<><Button variant="success" size="sm" disabled={busy} onClick={()=>onAction("approve",user)}>Approve</Button><Button variant="danger" size="sm" disabled={busy} onClick={()=>onAction("reject",user)}>Reject</Button></>}
      {user.status==="approved"&&<Button variant="outline" size="sm" disabled={busy||user.role==="admin"} onClick={()=>onAction("deactivate",user)}>Deactivate</Button>}
      {user.status==="deactivated"&&<Button variant="success" size="sm" disabled={busy} onClick={()=>onAction("reactivate",user)}>Reactivate</Button>}
      {["pending","rejected","deactivated"].includes(user.status)&&<Button variant="danger" size="sm" disabled={busy||user.role==="admin"} onClick={()=>onAction("delete",user)}>Delete</Button>}
      {user.status==="deactivated"&&<Button variant="secondary" size="sm" onClick={()=>setDetail(user)}>Details</Button>}
    </div>},
  ];
  return <section className="fmr-admin__section">
    <h2>{labels[status]}</h2>
    <div className="fmr-admin__filters">
      <Input label="Search accounts" type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Name, email or employee ID"/>
      {status!=="pending"&&<Select label="Role" value={role} onChange={event=>setRole(event.target.value)}><option value="all">All roles</option>{accountRoles.map(value=><option key={value} value={value}>{value}</option>)}</Select>}
      {status==="all"&&<Select label="Account status" value={statusFilter} onChange={event=>setStatusFilter(event.target.value)}><option value="all">All statuses</option>{overviewStatuses.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</Select>}
      <Select label="Sort by" value={sort} onChange={event=>setSort(event.target.value)}><option value="name">Employee name</option><option value="id">Employee ID</option></Select>
    </div>
    <p className="fmr-admin__muted" role="status">{visible.length} of {users.length} accounts</p>
    {visible.length===0?<EmptyState title={users.length?"No matching accounts":"No accounts in this category"} description={users.length?"Change your search or role filter.":"Accounts will appear here when their status changes."}/>:<DataTable layout="records" key={JSON.stringify([status,query,role,sort,statusFilter])} label={labels[status]} rows={visible} columns={columns} rowKey={user=>user.employee_id}/>}
    {detail&&<Dialog title="Account details" onClose={()=>setDetail(null)}><dl className="fmr-admin__details"><div><dt>Name</dt><dd>{name(detail)}</dd></div><div><dt>Employee ID</dt><dd>{detail.employee_id}</dd></div><div><dt>Email</dt><dd>{detail.email}</dd></div><div><dt>Role</dt><dd>{detail.role||"Not assigned"}</dd></div><div><dt>Gender</dt><dd>{detail.gender||"Not recorded"}</dd></div><div><dt>Status</dt><dd>{detail.status}</dd></div></dl><Button variant="secondary" onClick={()=>setDetail(null)}>Close</Button></Dialog>}
  </section>;
}

const warnings = {
  delete:"Permanent deletion cannot be undone. Accounts with protected operational records cannot be deleted. Existing login sessions will be removed.",
  approve: "This grants the selected role to the employee. Verify their identity and authorization before confirming.",
  reject: "This rejects the pending request. The employee will not be able to sign in with this account.",
  deactivate: "This removes account access and revokes active login sessions. Existing vehicle assignments are not automatically removed by this operation.",
  reactivate: "This restores account access with the existing role. The employee must sign in again.",
};
export function AccountConfirmation({ confirmation, role, setRole, deleteConfirmation="", setDeleteConfirmation, busy, onConfirm, onClose }) {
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
      {action==="delete"&&<Input label={"Type employee ID "+user.employee_id+" to confirm"} value={deleteConfirmation} required disabled={busy} onChange={e=>setDeleteConfirmation(e.target.value)}/>}
      <div className="fmr-admin__actions">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={action === "reject" || action === "deactivate" || action==="delete" ? "danger" : "success"} loading={busy} loadingLabel="Processing…" disabled={!accountOperation(action, user, role,deleteConfirmation)}>Confirm {action}</Button>
      </div>
    </form>
  </Dialog>;
}

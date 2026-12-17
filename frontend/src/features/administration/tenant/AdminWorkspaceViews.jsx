import Card from "../../../shared/components/Card.jsx";
import StatCard from "../../../shared/components/StatCard.jsx";
import Button from "../../../shared/components/Button.jsx";
import Input from "../../../shared/components/Input.jsx";
import Select from "../../../shared/components/Select.jsx";
import {employeeDirectoryRoles,employeePageSizes} from "../../tenant/tenant-client.js";
import "./AdminWorkspaceViews.css";

const metricDescriptions = {
  employees: "All membership records",
  pending: "Awaiting an administrator decision",
  approved: "Approved organization memberships",
  deactivated: "Currently deactivated memberships",
  rejected: "Applications not approved",
};

const metricTones = {
  employees: "info",
  pending: "warning",
  approved: "success",
  deactivated: "neutral",
  rejected: "danger",
};

/** Presentation only: the workspace supplies validated, organization-scoped data. */
export function AdminOverview({ summary, items, navigate, busy }) {
  return <>
    <div className="fmr-tenant-admin__metrics tw:grid tw:min-w-0 tw:gap-4" aria-label="Membership statistics">
      {items.filter(item => Object.hasOwn(metricTones, item.id)).map(item => {
        const key = item.id === "employees" ? "total" : item.id;
        return <StatCard
          key={key}
          className={key === "total" ? "fmr-tenant-admin__total" : ""}
          label={key === "total" ? "Total memberships" : item.label}
          icon={item.icon}
          variant={metricTones[item.id]}
          value={BigInt(summary[key]).toLocaleString("en-US")}
          valueAttributes={{ "data-membership-count": key }}
          detail={<div className="tw:grid tw:gap-3">
            <p className="tw:m-0">{metricDescriptions[item.id]}</p>
            <Button variant={item.id === "pending" && BigInt(summary[key]) > 0n ? "primary" : "secondary"} disabled={busy}
              onClick={() => navigate(item.id)}>View {item.label.toLowerCase()}</Button>
          </div>}
        />;
      })}
    </div>
    <Card>
      <div className="fmr-tenant-admin__directory-action tw:flex tw:min-w-0 tw:flex-wrap tw:gap-4 tw:items-center tw:justify-between">
        <div>
          <h3>Employee access</h3>
          <p>Review applications and manage access to this organization. Account status and organization membership are separate.</p>
        </div>
        <Button variant="primary" icon="search" disabled={busy} onClick={() => navigate("employees")}>Open employee directory</Button>
      </div>
    </Card>
  </>;
}

export function AdminEmployeeSearch({ value, onChange, onSubmit, onClear, membershipRole, onRoleChange, limit, onLimitChange }) {
  return <Card>
    <form className="fmr-tenant-admin__search tw:grid tw:min-w-0 tw:gap-4 tw:items-end" onSubmit={onSubmit}>
      <Input label="Search employees by name or employee ID" name="employeeSearch"
        type="search" placeholder="Enter a name or employee ID" maxLength={80} value={value} onChange={event => onChange(event.target.value)} />
      <div className="tw:flex tw:flex-wrap tw:gap-2">
        <Button type="submit" icon="search">Search employees</Button>
        <Button type="button" variant="secondary" onClick={onClear}>Clear search</Button>
      </div>
    </form>
    <div className="tw:grid tw:gap-4 tw:mt-4 tw:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
      <Select label="Employee role" name="employeeRoleFilter" value={membershipRole} onChange={event=>onRoleChange(event.target.value)}>
        <option value="">All roles</option>{employeeDirectoryRoles.map(role=><option key={role} value={role}>{role==="admin"?"Administrator":role}</option>)}
      </Select>
      <Select label="Records per page" name="employeePageSize" value={limit} onChange={event=>onLimitChange(Number(event.target.value))}>
        {employeePageSizes.map(size=><option key={size} value={size}>{size}</option>)}
      </Select>
    </div>
  </Card>;
}

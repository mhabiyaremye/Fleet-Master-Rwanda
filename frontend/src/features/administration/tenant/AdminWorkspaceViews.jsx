import Card from "../../../shared/components/Card.jsx";
import StatCard from "../../../shared/components/StatCard.jsx";
import Button from "../../../shared/components/Button.jsx";
import Input from "../../../shared/components/Input.jsx";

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
    <div className="tw:grid tw:min-w-0 tw:grid-cols-1 tw:gap-4 tw:sm:grid-cols-2 tw:xl:grid-cols-3" aria-label="Membership statistics">
      {items.filter(item => Object.hasOwn(metricTones, item.id)).map(item => {
        const key = item.id === "employees" ? "total" : item.id;
        return <StatCard
          key={key}
          label={key === "total" ? "Total memberships" : item.label}
          icon={item.icon}
          variant={metricTones[item.id]}
          value={BigInt(summary[key]).toLocaleString("en-US")}
          valueAttributes={{ "data-membership-count": key }}
          detail={<Button variant="secondary" disabled={busy}
            onClick={() => navigate(item.id)}>View {item.label.toLowerCase()}</Button>}
        />;
      })}
    </div>
    <Card>
      <div className="tw:flex tw:min-w-0 tw:flex-col tw:gap-3 tw:lg:flex-row tw:lg:items-center tw:lg:justify-between">
        <div>
          <h3>Employee access</h3>
          <p>Review applications and manage access to this organization. Account status and organization membership are separate.</p>
        </div>
        <Button variant="primary" icon="search" disabled={busy} onClick={() => navigate("employees")}>Open employee directory</Button>
      </div>
    </Card>
  </>;
}

export function AdminEmployeeSearch({ value, onChange, onSubmit, onClear }) {
  return <Card>
    <form className="tw:grid tw:min-w-0 tw:gap-3 tw:lg:grid-cols-[minmax(0,1fr)_auto] tw:lg:items-end" onSubmit={onSubmit}>
      <Input label="Search employees by name or employee ID" name="employeeSearch"
        type="search" maxLength={80} value={value} onChange={event => onChange(event.target.value)} />
      <div className="tw:flex tw:flex-wrap tw:gap-2">
        <Button type="submit" icon="search">Search employees</Button>
        <Button type="button" variant="secondary" onClick={onClear}>Clear search</Button>
      </div>
    </form>
  </Card>;
}

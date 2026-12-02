import Icon from "./Icon.jsx";

// Flat navigation remains supported by the administrator workspace.
export default function DashboardNavigation({ items = [], groups, active, onChange, disabled = false, label = "Workspace navigation" }) {
  const renderItem = ({ id, label: itemLabel, icon }) => (
    <button key={id} type="button" title={itemLabel} className={active === id ? "active" : ""}
      aria-current={active === id ? "page" : undefined}
      disabled={disabled} onClick={() => onChange(id)}>{icon && <Icon name={icon} />}<span>{itemLabel}</span></button>
  );
  return <nav className={["fmr-dashboard__navigation", groups && "fmr-dashboard__navigation--grouped"].filter(Boolean).join(" ")} aria-label={label}>
    {groups ? groups.map(group => <div key={group.id} className="fmr-dashboard__nav-group" role="group" aria-label={group.label}>
      <p className="fmr-dashboard__nav-group-label" aria-hidden="true">{group.label}</p>
      {group.items.map(renderItem)}
    </div>) : items.map(renderItem)}
  </nav>;
}

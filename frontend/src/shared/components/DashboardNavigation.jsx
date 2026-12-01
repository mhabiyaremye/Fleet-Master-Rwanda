import Icon from "./Icon.jsx";

export default function DashboardNavigation({ items, active, onChange, disabled = false, label = "Workspace navigation" }) {
  return <nav className="fmr-dashboard__navigation" aria-label={label}>
    {items.map(({ id, label: itemLabel, icon }) => (
      <button key={id} type="button" className={active === id ? "active" : ""}
        aria-current={active === id ? "page" : undefined}
        disabled={disabled} onClick={() => onChange(id)}>{icon && <Icon name={icon} />}<span>{itemLabel}</span></button>
    ))}
  </nav>;
}

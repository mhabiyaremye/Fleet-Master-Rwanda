export default function DashboardNavigation({ items, active, onChange, disabled = false, label = "Workspace navigation" }) {
  return <nav className="fmr-dashboard__navigation" aria-label={label}>
    {items.map(({ id, label: itemLabel }) => (
      <button key={id} type="button" className={active === id ? "active" : ""}
        aria-current={active === id ? "page" : undefined}
        disabled={disabled} onClick={() => onChange(id)}>{itemLabel}</button>
    ))}
  </nav>;
}

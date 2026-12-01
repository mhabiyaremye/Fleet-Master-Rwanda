import "./EmptyState.css";

/** Empty content, not a loading or error state. Callers own action behavior. */
export default function EmptyState({ title, description, action, icon, className = "", ...props }) {
  return (
    <div {...props} className={["fmr-empty-state", className].filter(Boolean).join(" ")}>
      {icon != null && <span className="fmr-empty-state__icon" aria-hidden="true">{icon}</span>}
      <p className="fmr-empty-state__title">{title}</p>
      {description != null && <p className="fmr-empty-state__description">{description}</p>}
      {action != null && <div className="fmr-empty-state__action">{action}</div>}
    </div>
  );
}

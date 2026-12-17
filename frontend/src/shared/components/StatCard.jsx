import Card from "./Card.jsx";
import Icon from "./Icon.jsx";
import "./StatCard.css";

const variants = new Set(["neutral", "info", "success", "warning", "danger"]);

/** Display a supplied metric without computing or inventing business data. */
export default function StatCard({
  label,
  value,
  detail,
  valueAttributes = {},
  icon,
  variant = "neutral",
  className = "",
  ...props
}) {
  const tone = variants.has(variant) ? variant : "neutral";

  return (
    <Card
      {...props}
      className={["fmr-stat-card", `fmr-stat-card--${tone}`, icon && "fmr-stat-card--illustrated", className].filter(Boolean).join(" ")}
    >
      {icon && <span className="fmr-stat-card__icon"><Icon name={icon} /></span>}
      <dl className="fmr-stat-card__metric">
        <dt className="fmr-stat-card__label">{label}</dt>
        <dd {...valueAttributes} className="fmr-stat-card__value">{value ?? "Not available"}</dd>
      </dl>
      {detail != null && detail !== "" && (
        <div className="fmr-stat-card__detail">{detail}</div>
      )}
    </Card>
  );
}

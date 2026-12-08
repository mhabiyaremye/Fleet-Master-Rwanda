import "./StatusBadge.css";

const variants = new Set(["neutral", "info", "success", "warning", "danger"]);

/** Visible status text is required; color is supplementary. */
export default function StatusBadge({ children, variant = "neutral", className = "", ...props }) {
  const tone = variants.has(variant) ? variant : "neutral";
  return (
    <span {...props} className={["fmr-status-badge", `fmr-status-badge--${tone}`, className].filter(Boolean).join(" ")}>
      <span className="fmr-status-badge__dot" aria-hidden="true" />
      <span className="fmr-status-badge__text">{children}</span>
    </span>
  );
}

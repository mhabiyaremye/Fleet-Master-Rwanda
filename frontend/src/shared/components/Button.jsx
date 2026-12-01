import Icon from "./Icon.jsx";
import "./Button.css";

const variants = new Set(["primary", "secondary", "success", "danger", "outline", "ghost"]);
const sizes = new Set(["sm", "md", "lg"]);

/**
 * Native button with consistent visual and pending states.
 * Callers own request lifecycle, authorization and accessible action labels.
 */
export default function Button({
  children,
  variant = "primary",
  size = "md",
  type = "button",
  loading = false,
  loadingLabel,
  icon,
  disabled = false,
  className = "",
  ...props
}) {
  const safeVariant = variants.has(variant) ? variant : "primary";
  const safeSize = sizes.has(size) ? size : "md";
  const safeType = ["button", "submit", "reset"].includes(type) ? type : "button";

  return (
    <button
      {...props}
      type={safeType}
      className={["fmr-button", `fmr-button--${safeVariant}`, `fmr-button--${safeSize}`, className].filter(Boolean).join(" ")}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? <span className="fmr-button__spinner" aria-hidden="true" /> : icon && <Icon name={icon} />}
      <span className="fmr-button__label">
        {loading && loadingLabel != null ? loadingLabel : children}
      </span>
    </button>
  );
}

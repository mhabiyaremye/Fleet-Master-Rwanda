import "./Alert.css";

const variants = new Set(["info", "success", "warning", "error"]);
const titles = {
  info: "Information",
  success: "Success",
  warning: "Attention",
  error: "Error",
};

/**
 * Accessible operation feedback. Mount the region before an async request
 * and keep its variant stable so subsequent content changes are announced.
 * Callers are responsible for safe, user-facing message text.
 */
export default function Alert({
  children,
  variant = "info",
  title,
  className = "",
  onDismiss,
  ...props
}) {
  const tone = variants.has(variant) ? variant : "info";
  const hasContent = children != null && children !== false && children !== "";

  return (
    <div
      {...props}
      className={["fmr-alert-region", className].filter(Boolean).join(" ")}
      role={tone === "error" ? "alert" : "status"}
      aria-atomic="true"
    >
      {hasContent && (
        <div className={`fmr-alert fmr-alert--${tone}`}>
          <span className="fmr-alert__marker" aria-hidden="true">
            {tone === "success" ? "✓" : tone === "info" ? "i" : "!"}
          </span>
          <div className="fmr-alert__body">
            <div className="fmr-alert__title">{title || titles[tone]}</div>
            <div className="fmr-alert__message">{children}</div>
          </div>
          {onDismiss && <button type="button" className="fmr-alert__dismiss" aria-label="Dismiss message" onClick={onDismiss}>×</button>}
        </div>
      )}
    </div>
  );
}

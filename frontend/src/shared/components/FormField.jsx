import { useId } from "react";
import Icon from "./Icon.jsx";
import "./FormField.css";

/**
 * Internal field composition shared by Input, Select and Textarea.
 * Supply a visible label (preferred) or an accessible name on the control.
 * Native validation attributes are forwarded; business validation stays with callers.
 */
export default function FormField({
  as: Control,
  id,
  label,
  labelIcon,
  hint,
  error,
  required = false,
  className = "",
  fieldClassName = "",
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...props
}) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const hasHint = Boolean(hint);
  const hasError = Boolean(error);
  const descriptionIds = [
    ...(typeof describedBy === "string" ? describedBy.split(/\s+/).filter(Boolean) : []),
    ...(hasHint ? [hintId] : []),
    ...(hasError ? [errorId] : []),
  ];
  const description = [...new Set(descriptionIds)].join(" ") || undefined;

  return (
    <div className={["fmr-field", fieldClassName].filter(Boolean).join(" ")}>
      {label != null && (
        <label className="fmr-field__label" htmlFor={controlId}>
          {labelIcon && <span className="fmr-field__label-icon"><Icon name={labelIcon} /></span>}
          {label}
          {required && <span className="fmr-field__required" aria-hidden="true"> *</span>}
        </label>
      )}
      <Control
        {...props}
        id={controlId}
        className={["fmr-field__control", className].filter(Boolean).join(" ")}
        required={required}
        aria-describedby={description}
        aria-invalid={hasError ? true : invalid}
      />
      {hasHint && <p className="fmr-field__hint" id={hintId}>{hint}</p>}
      {hasError && <p className="fmr-field__error" id={errorId}>{error}</p>}
    </div>
  );
}

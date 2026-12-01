import "./Card.css";

/** Reusable surface; layout and interactive behavior belong to the caller. */
export default function Card({ children, className = "", ...props }) {
  return (
    <div
      {...props}
      className={["fmr-card", className].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}

import { useEffect, useState } from "react";
import Alert from "./Alert.jsx";

/** Transient feedback only. Persistent security and recovery messages use Alert. */
export default function Feedback({ message, clear, variant = "success", title, duration = 10000 }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!message || hovered || focused) return;
    let timer;
    function schedule() {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(() => clear(""), duration);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [message, clear, duration, hovered, focused]);
  return <div className="fmr-feedback"
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <Alert variant={variant} title={title} onDismiss={message ? () => clear("") : undefined}>{message}</Alert>
  </div>;
}

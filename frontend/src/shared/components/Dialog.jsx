import { useEffect, useId, useRef } from "react";
import Button from "./Button.jsx";
import "./Dialog.css";

/** Mounted only while requested open. Native modal provides background inertness. */
export default function Dialog({ title, children, busy = false, onClose, className = "" }) {
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected && !previous.matches(":disabled")) {
        previous.focus();
      } else if (document.getElementById("dashboard-main")) {
        document.getElementById("dashboard-main").focus();
      }
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [title]);

  return (
    <dialog ref={dialogRef} className={["fmr-dialog",className].filter(Boolean).join(" ")} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header className="fmr-dialog__header">
        <h2 ref={headingRef} id={titleId} tabIndex={-1}>{title}</h2>
        <Button variant="secondary" disabled={busy} onClick={onClose} aria-label="Close dialog">Close</Button>
      </header>
      <div className="fmr-dialog__body">{children}</div>
    </dialog>
  );
}

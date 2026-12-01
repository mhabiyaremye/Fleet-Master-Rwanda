import Alert from "../../../shared/components/Alert.jsx";
import Button from "../../../shared/components/Button.jsx";

export default function FleetLoadState({ state, message, onRetry, busy = false }) {
  if (state === "loading") {
    return <Alert variant="info" title="Loading fleet">Retrieving vehicle information…</Alert>;
  }
  if (state === "error") {
    return (
      <div className="fmr-fleet-load-error">
        <Alert variant="error" title="Fleet unavailable">{message || "Unable to load vehicles."}</Alert>
        <Button icon="refresh" onClick={onRetry} variant="secondary" disabled={busy}>Retry loading</Button>
      </div>
    );
  }
  if (state === "ready") {
    return <div className="fmr-fleet-refresh"><Button icon="refresh" variant="secondary" disabled={busy} onClick={onRetry}>Refresh fleet records</Button></div>;
  }
  return null;
}

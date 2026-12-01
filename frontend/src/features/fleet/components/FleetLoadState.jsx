import Alert from "../../../shared/components/Alert.jsx";
import Button from "../../../shared/components/Button.jsx";

export default function FleetLoadState({ state, message, onRetry }) {
  if (state === "loading") {
    return <Alert variant="info" title="Loading fleet">Retrieving vehicle information…</Alert>;
  }
  if (state === "error") {
    return (
      <div className="fmr-fleet-load-error">
        <Alert variant="error" title="Fleet unavailable">{message || "Unable to load vehicles."}</Alert>
        <Button onClick={onRetry} variant="secondary">Retry loading</Button>
      </div>
    );
  }
  return null;
}

import Alert from "./Alert.jsx";
import Card from "./Card.jsx";
import "./RouteRecovery.css";

export default function RouteLoading() {
  return (
    <main className="fmr-route-recovery" aria-label="Loading workspace" aria-busy="true">
      <Card className="fmr-route-recovery__card">
        <Alert variant="info" title="Loading workspace">Preparing your workspace…</Alert>
      </Card>
    </main>
  );
}

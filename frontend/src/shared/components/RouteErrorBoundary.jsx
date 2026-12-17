import { Component } from "react";
import Button from "./Button.jsx";
import Alert from "./Alert.jsx";
import Card from "./Card.jsx";
import "./RouteRecovery.css";

export default class RouteErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="fmr-route-recovery" aria-label="Workspace recovery">
        <Card className="fmr-route-recovery__card">
          <h1>Unable to open this page</h1>
          <Alert variant="error" title="Recovery required">Reload this page to try again. If you were saving changes, check the relevant records before repeating the operation.</Alert>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </Card>
      </main>
    );
  }
}

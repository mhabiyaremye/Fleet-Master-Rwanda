import { useId, useState } from "react";
import Icon from "../components/Icon.jsx";

const features = [
  { id:"vehicles", icon:"vehicle", label:"Vehicles", detail:"Register vehicles and monitor availability, assignments and service status." },
  { id:"drivers", icon:"users", label:"Drivers", detail:"Assign eligible employees to vehicles and maintain assignment records." },
  { id:"maintenance", icon:"maintenance", label:"Maintenance", detail:"Record service work, track completion and confirm vehicle readiness." },
  { id:"fuel", icon:"fuel", label:"Fuel budgets", detail:"Estimate fuel and electricity costs and prepare budget drafts for review." },
];

export default function AuthFeaturePreview() {
  const [active, setActive] = useState("vehicles");
  const detailId = useId();
  const selected = features.find(feature => feature.id === active);
  return <section className="fmr-auth-features" aria-label="Explore FMR capabilities">
    <div className="fmr-auth-features__controls">
      {features.map(feature => <button key={feature.id} type="button" aria-pressed={active === feature.id}
        aria-controls={detailId} onClick={() => setActive(feature.id)}>
        <Icon name={feature.icon} /><span>{feature.label}</span>
      </button>)}
    </div>
    <div className="fmr-auth-features__detail" id={detailId} aria-live="polite">
      <p key={selected.id}>{selected.detail}</p>
    </div>
  </section>;
}

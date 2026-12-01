import { useId, useState } from "react";
import Icon from "../components/Icon.jsx";

const features = [
  { id:"vehicles", icon:"vehicle", label:"Vehicles", title:"Vehicle directory", detail:"Register vehicles and monitor availability, assignments and service status.", steps:[["add","Register vehicle"],["details","Review records"],["vehicle","Manage availability"]] },
  { id:"drivers", icon:"users", label:"Drivers", title:"Driver assignments", detail:"Assign eligible employees to vehicles and maintain assignment records.", steps:[["approved","Approved driver"],["vehicle","Assign vehicle"],["details","Assignment history"]] },
  { id:"maintenance", icon:"maintenance", label:"Maintenance", title:"Maintenance lifecycle", detail:"Record service work, track completion and confirm vehicle readiness.", steps:[["maintenance","Start service"],["check","Complete maintenance"],["shield","Confirm readiness"]] },
  { id:"gps", icon:"location", label:"Live GPS tracking", planned:true, title:"Live GPS tracking — planned", detail:"Planned integration with vehicle GPS devices to view position, movement and journey history. Not yet available.", steps:[["signal","Connect GPS device"],["location","Receive vehicle position"],["route","View journey history"]] },
  { id:"fuel", icon:"fuel", label:"Fuel budgets", title:"Monthly budget preparation", detail:"Estimate fuel and electricity costs and prepare budget drafts for review.", steps:[["vehicle","Include vehicles"],["fuel","Estimate energy costs"],["wallet","Save budget draft"]] },
];

export default function AuthFeaturePreview() {
  const [active, setActive] = useState("vehicles");
  const detailId = useId();
  const selected = features.find(feature => feature.id === active);
  return <section className="fmr-auth-features" aria-label="Explore FMR capabilities">
    <div className="fmr-auth-features__top"><span><Icon name="overview" /> Explore the workspace</span><span>Product preview</span></div>
    <div className="fmr-auth-features__controls">
      {features.map(feature => <button key={feature.id} type="button" aria-pressed={active === feature.id}
        aria-controls={detailId} onClick={() => setActive(feature.id)}>
        <Icon name={feature.icon} /><span>{feature.label}{feature.planned && <small className="fmr-auth-features__planned">Planned</small>}</span>
      </button>)}
    </div>
    <div className="fmr-auth-features__detail" id={detailId} aria-live="polite">
      <div className="fmr-auth-features__scene" key={selected.id}>
        <div className="fmr-auth-features__scene-title"><span className="fmr-auth-features__tile"><Icon name={selected.icon} /></span><div><h2>{selected.title}</h2><p>{selected.detail}</p></div></div>
        <ol className="fmr-auth-features__steps" aria-label="Example workflow">
          {selected.steps.map(([icon,label]) => <li key={label}><span className="fmr-auth-features__step-icon"><Icon name={icon} /></span><span>{label}</span></li>)}
        </ol>
      </div>
    </div>
    <p className="fmr-auth-features__caption">Explore example workflows — no live fleet data is displayed. Live GPS tracking is planned, not yet available.</p>
  </section>;
}

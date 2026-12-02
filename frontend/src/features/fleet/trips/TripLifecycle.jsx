import { useState } from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import { tripLifecycle } from "./trip-lifecycle.js";

export default function TripLifecycle({busy=false}) {
  const [selected,setSelected]=useState("authorization");
  const stage=tripLifecycle.find(item=>item.id===selected);
  return <Card className="fmr-trip-lifecycle">
    <h3>Trip records and lifecycle</h3>
    <p>Explore the planned workflows. No trip records or lifecycle services are connected.</p>
    <div className="fmr-trip-lifecycle__tabs" role="group" aria-label="Trip lifecycle sections">
      {tripLifecycle.map(item=><Button key={item.id} variant={selected===item.id?"primary":"secondary"} size="sm" aria-pressed={selected===item.id} disabled={busy} onClick={()=>setSelected(item.id)}>{item.label}</Button>)}
    </div>
    <section className="fmr-trip-lifecycle__section" aria-label={stage.label}>
      <h4>{stage.label}</h4>
      <p><strong>Responsible role:</strong> {stage.owner}</p>
      <p>{stage.description}</p>
      <p role="status">Not connected — record values and actions are unavailable.</p>
      <dl className="fmr-trip-fields">{stage.fields.map(field=><div key={field}><dt>{field}</dt><dd>Not retrieved</dd></div>)}</dl>
      <Button variant="secondary" disabled>{stage.action} unavailable</Button>
    </section>
  </Card>;
}

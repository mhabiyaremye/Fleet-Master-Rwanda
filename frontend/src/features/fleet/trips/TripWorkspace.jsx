import { useEffect, useState } from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import { apiFetch } from "../../../services/api.js";
import { readDriverDirectory, driverName } from "../drivers/driver-directory.js";
import { emptyTripPlan, planningVehicles, validateTripPlan } from "./trip-planning.js";
import TripLifecycle from "./TripLifecycle.jsx";
import "./trip-workspace.css";

export function TripPlanner({vehicles=[],drivers=[],driverState="loading",onRetry,busy=false}) {
  const [plan,setPlan]=useState(emptyTripPlan);
  const [review,setReview]=useState(null);
  const [error,setError]=useState("");
  function change(field,value){setPlan(current=>({...current,[field]:value}));setReview(null);setError("");}
  function preview(event){
    event.preventDefault();
    const result=validateTripPlan(plan,vehicles,drivers);
    setReview(result.ok?result.plan:null);
    setError(result.ok?"":result.message);
  }
  const candidates=planningVehicles(vehicles);
  const field=(name,label,type="text")=><div><label htmlFor={"trip-"+name}>{label}</label><input id={"trip-"+name} type={type} value={plan[name]} onChange={e=>change(name,e.target.value)} required maxLength={type==="text"?200:undefined}/></div>;
  return <section className="fmr-trip-workspace" aria-label="Trip management">
    <header><h2>Trip management</h2><p>Prepare operational trip plans using current fleet and approved driver records.</p></header>
    <Alert variant="info" title="Planning preview only">Trip storage, scheduling conflicts, driver eligibility, financial authorization and dispatch are not connected. No trip is saved or submitted.</Alert>
    <Card><h3>Trip register</h3><p role="status">Trip records have not been retrieved. Scheduling, dispatch and history require the trip service.</p><div className="fmr-trip-register"><span>Reference</span><span>Journey</span><span>Schedule</span><span>Assigned resources</span><span>Recorded status</span></div><p>No connected register — not an empty trip history.</p></Card>
    <Card><h3>Prepare trip plan</h3>
      {driverState==="loading" && <p role="status">Loading approved drivers…</p>}
      {driverState==="error" && <><Alert variant="error" title="Driver records unavailable">Unable to retrieve approved drivers.</Alert><Button variant="secondary" onClick={onRetry} disabled={busy}>Retry drivers</Button></>}
      {driverState==="ready" && !drivers.length && <p>No approved drivers returned.</p>}
      <form onSubmit={preview} className="fmr-trip-form">
        <fieldset disabled={busy}>
          <legend>Trip details</legend>
          <div className="fmr-trip-fields">
            {field("purpose","Trip purpose")}{field("origin","Departure location")}{field("destination","Destination")}
            {field("departure","Departure date","date")}{field("returnDate","Expected return date","date")}
            <div><label htmlFor="trip-vehicleId">Vehicle</label><select id="trip-vehicleId" required value={plan.vehicleId} onChange={e=>change("vehicleId",e.target.value)}><option value="">Select vehicle</option>{candidates.map(v=><option key={v.vehicle_id} value={String(v.vehicle_id)}>{v.plate_number} — {v.status}</option>)}</select></div>
            <div><label htmlFor="trip-driverId">Driver</label><select id="trip-driverId" required disabled={driverState!=="ready"} value={plan.driverId} onChange={e=>change("driverId",e.target.value)}><option value="">Select approved driver</option>{drivers.map(d=><option key={d.employee_id} value={d.employee_id}>{driverName(d)} ({d.employee_id})</option>)}</select></div>
            <div><label htmlFor="trip-budget">Estimated budget (RWF)</label><input id="trip-budget" inputMode="numeric" pattern="[0-9]{1,12}" required value={plan.budget} onChange={e=>change("budget",e.target.value)}/></div>
          </div>
          <p>Recorded vehicle status and account approval do not establish trip availability or legal driving eligibility.</p><p>Include expected accommodation, meals and other journey costs in the estimated budget. Driver expense requests will require separate trip-linked review and financial approval.</p>
          <Button type="submit" disabled={driverState!=="ready"||!drivers.length||!candidates.length}>Preview trip plan</Button>
        </fieldset>
      </form>
      {error && <Alert variant="error" title="Review trip details">{error}</Alert>}
      {review && <section aria-label="Local trip preview" className="fmr-trip-preview"><h3>Local trip preview</h3><p>{review.purpose}: {review.origin} → {review.destination}</p><p>{review.departure} to {review.returnDate}</p><p>Vehicle reference: {review.vehicleId}; Driver reference: {review.driverId}</p><p>Estimated budget: {new Intl.NumberFormat("en-RW").format(review.budget)} RWF</p><p role="status">Not saved or submitted. Preview is lost when leaving this workspace.</p></section>}
      <Button variant="secondary" disabled>Submit trip unavailable</Button>
    </Card>
    <TripLifecycle busy={busy}/>
  </section>;
}

export default function TripWorkspace({vehicles,busy=false}) {
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState({state:"loading",drivers:[]});
  useEffect(()=>{
    const controller=new AbortController();
    let active=true;
    async function load(){
      try {
        const token=sessionStorage.getItem("token");
        if(!token) throw new Error("Session unavailable");
        const response=await apiFetch("/vehicles/approved-employees",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
        const drivers=await readDriverDirectory(response);
        if(active) setResult({state:"ready",drivers});
      } catch {if(active) setResult({state:"error",drivers:[]});}
    }
    load();
    return ()=>{active=false;controller.abort();};
  },[attempt]);
  function retry(){setResult({state:"loading",drivers:[]});setAttempt(v=>v+1);}
  return <TripPlanner vehicles={vehicles} drivers={result.drivers} driverState={result.state} onRetry={retry} busy={busy}/>;
}

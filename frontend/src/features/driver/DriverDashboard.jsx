import {useEffect,useState} from "react";
import DashboardLayout from "../../shared/layouts/DashboardLayout.jsx";
import DashboardNavigation from "../../shared/components/DashboardNavigation.jsx";
import Card from "../../shared/components/Card.jsx";
import WorkspaceActions from "../../shared/components/WorkspaceActions.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {apiFetch} from "../../services/api.js";
import {readDisplayProfile} from "../../services/display-profile.js";
import DocumentPreparation from "../fleet/documents/DocumentPreparation.jsx";
import TripExpensePreparation from "./TripExpensePreparation.jsx";
import {driverSections,inspectionItems,reviewInspection,reviewDriverReport} from "./driver-workspace.js";
import "./driver-dashboard.css";

function Inspection(){
  const [values,setValues]=useState({}),[notes,setNotes]=useState(""),[phase,setPhase]=useState("Pre-trip"),[preview,setPreview]=useState(null),[error,setError]=useState("");
  function clearReview(){setPreview(null);setError("");}
  function review(e){e.preventDefault();const result=reviewInspection(values,notes);setPreview(result);setError(result?"":"Complete all checks and describe any defect or unchecked item.");}
  return <Card><h3>Vehicle inspection preview</h3><p>No assigned vehicle has been retrieved. Use synthetic observations only; this is not a roadworthiness certification.</p><form className="fmr-driver-form" onSubmit={review}>
    <label htmlFor="inspection-phase">Inspection stage</label><select id="inspection-phase" value={phase} onChange={e=>{setPhase(e.target.value);setValues({});setNotes("");clearReview();}}><option>Pre-trip</option><option>Post-trip</option></select>
    {inspectionItems.map((item,i)=><div key={item}><label htmlFor={"inspection-"+i}>{item}</label><select required id={"inspection-"+i} value={values[item]||""} onChange={e=>{setValues(v=>({...v,[item]:e.target.value}));clearReview();}}><option value="">Select observation</option><option value="pass">No defect observed</option><option value="defect">Defect observed</option><option value="not-checked">Not checked</option></select></div>)}
    <label htmlFor="inspection-notes">Observations</label><textarea id="inspection-notes" maxLength={2000} value={notes} onChange={e=>{setNotes(e.target.value);clearReview();}}/><Button type="submit">Preview inspection</Button>
  </form>{error&&<Alert variant="error">{error}</Alert>}{preview&&<Alert variant={preview.needsAttention?"warning":"info"}>{preview.needsAttention?"Attention required. Do not dispatch an unsafe vehicle.":"No defect indicated in sample observations. This does not certify vehicle safety."} Not saved or submitted.</Alert>}<Button disabled variant="secondary">Submit inspection unavailable</Button></Card>;
}
function Report({kind}){
  const [description,setDescription]=useState(""),[amount,setAmount]=useState(""),[preview,setPreview]=useState(null),[error,setError]=useState("");
  const label=kind==="expenses"?"Expense":kind==="incidents"?"Incident":"Message";
  function clear(){setPreview(null);setError("");}
  return <Card><h3>{label} preparation</h3><p>Local sample preview only. No assigned vehicle, trip or recipient routing has been retrieved.</p>{kind==="incidents"&&<Alert variant="warning">For an actual unsafe condition or emergency, stop safely and follow your organization's immediate reporting procedure. This interface does not transmit alerts.</Alert>}
    <form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();const result=reviewDriverReport(kind,description,amount);setPreview(result);setError(result?"":"Enter valid sample details.");}}>
      {kind==="expenses"&&<><label htmlFor="driver-expense">Amount (RWF)</label><input id="driver-expense" inputMode="decimal" required value={amount} onChange={e=>{setAmount(e.target.value);clear();}}/></>}
      <label htmlFor="driver-report">Details</label><textarea id="driver-report" required maxLength={2000} rows={4} value={description} onChange={e=>{setDescription(e.target.value);clear();}}/><Button type="submit">Preview {label.toLowerCase()}</Button>
    </form>{error&&<Alert variant="error">{error}</Alert>}{preview&&<section className="fmr-driver-local-preview" aria-label="Local report preview"><p>{preview.description}</p>{preview.amount&&<p>{preview.amount} RWF</p>}<p role="status">Not saved or submitted.</p></section>}<Button disabled variant="secondary">Submit {label.toLowerCase()} unavailable</Button></Card>;
}
export function DriverContent({section,profile,onNavigate}){
  const heading=driverSections.find(item=>item.id===section)?.label||"Overview";
  return <section className="fmr-driver-own-workspace" aria-label={heading}><header><h2>{heading}</h2><p>Own-account workspace. Operational records are not connected yet.</p></header>
    {section==="overview"&&<>
      <Card><h3>My operational workspace</h3><p>{profile.name} · Driver</p><Alert variant="info">Assigned vehicle, trips, document decisions and messages have not been retrieved. This does not establish that you have no assignments.</Alert></Card>
      <WorkspaceActions title="Trip and vehicle operations" onNavigate={onNavigate} items={[
        {id:"trips",icon:"route",label:"My trips",description:"Review the assigned-trip interface and journey responsibilities."},
        {id:"vehicle",icon:"vehicle",label:"Assigned vehicle",description:"Access the independent vehicle assignment interface."},
        {id:"expenses",icon:"wallet",label:"Trip expense requests",description:"Prepare accommodation, meals, fuel and other journey expenses."},
        {id:"inspection",icon:"shield",label:"Vehicle inspection",description:"Prepare pre-trip or post-trip inspection observations."},
      ]}/>
      <WorkspaceActions title="Personal records and support" onNavigate={onNavigate} items={[
        {id:"documents",icon:"details",label:"My documents",description:"Prepare personal driving documents for future secure upload."},
        {id:"incidents",icon:"alert",label:"Incident reporting",description:"Prepare incident details; use immediate reporting procedures for emergencies."},
        {id:"messages",icon:"mail",label:"Communications",description:"Prepare correspondence with Fleet Management."},
      ]}/>
    </>}
    {section==="profile"&&<Card><h3>My account</h3><p>{profile.name}</p><p>Role: Driver</p><dl><dt>Employee ID</dt><dd>Not connected</dd><dt>Driving eligibility</dt><dd>Not established</dd><dt>Licence verification</dt><dd>Not connected</dd></dl></Card>}
    {section==="documents"&&<Card><h3>My driver documents</h3><p>Stored documents, verification and renewal requests are not connected. Only your own documents will be available here.</p><DocumentPreparation ownerType="driver"/></Card>}
    {section==="vehicle"&&<Card><h3>My assigned vehicle</h3><p>Assignment, authorized vehicle details and documents are not connected. No fleet-wide vehicle directory is requested.</p></Card>}
    {section==="trips"&&<Card><h3>My assigned trips</h3><p>Trip instructions, schedule, dispatch and history are not connected.</p><Button disabled>Confirm departure unavailable</Button><Button disabled variant="secondary">Confirm return unavailable</Button><Button variant="secondary" onClick={()=>onNavigate("expenses")}>Prepare trip expense request</Button></Card>}
    {section==="inspection"&&<Inspection/>}
    {section==="expenses"&&<TripExpensePreparation/>}
    {["incidents","messages"].includes(section)&&<Report key={section} kind={section}/>}
  </section>;
}
export default function DriverDashboard(){
  const [section,setSection]=useState("overview"),[identity,setIdentity]=useState({state:"loading"}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    async function load(){try{const token=sessionStorage.getItem("token");if(!token)throw Error("Session unavailable");const response=await apiFetch("/auth/me",{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});if(!response.ok)throw Error("Profile unavailable");const profile=readDisplayProfile(await response.json());if(profile?.role!=="Driver"||sessionStorage.getItem("token")!==token)throw Error("Role unavailable");if(active)setIdentity({state:"ready",profile});}catch{if(active)setIdentity({state:"error"});}}
    load();return()=>{active=false;controller.abort();};
  },[attempt]);
  const heading=driverSections.find(s=>s.id===section).label;
  return <DashboardLayout title="Driver Dashboard" workspaceLabel="Driver operations" currentSection={heading} navigation={close=><DashboardNavigation items={driverSections} active={section} disabled={identity.state!=="ready"} label="Driver navigation" onChange={id=>{setSection(id);close();}}/>}>
    {identity.state==="loading"&&<Alert variant="info">Verifying driver account…</Alert>}
    {identity.state==="error"&&<Card><Alert variant="error">Driver account could not be verified. Sign in with an authorized driver account.</Alert><Button variant="secondary" onClick={()=>{setIdentity({state:"loading"});setAttempt(v=>v+1);}}>Retry account verification</Button></Card>}
    {identity.state==="ready"&&<DriverContent key={section} section={section} profile={identity.profile} onNavigate={setSection}/>}
  </DashboardLayout>;
}

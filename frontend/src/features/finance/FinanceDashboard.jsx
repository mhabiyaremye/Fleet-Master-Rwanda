import {useEffect,useState} from "react";
import DashboardLayout from "../../shared/layouts/DashboardLayout.jsx";
import DashboardNavigation from "../../shared/components/DashboardNavigation.jsx";
import Card from "../../shared/components/Card.jsx";
import WorkspaceActions from "../../shared/components/WorkspaceActions.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {apiFetch} from "../../services/api.js";
import {readDisplayProfile} from "../../services/display-profile.js";
import {formatHundredths} from "../fleet/fuel-planning/fuel-plan.js";
import {financeSections,sampleVariance,reviewSampleDecision} from "./finance-workspace.js";
import "./finance-dashboard.css";

const money=v=>(v<0n?"−":"")+formatHundredths(v<0n?-v:v)+" RWF";
function DecisionPreview(){
 const [decision,setDecision]=useState("approve"),[requested,setRequested]=useState(""),[approved,setApproved]=useState(""),[notes,setNotes]=useState(""),[result,setResult]=useState(null),[error,setError]=useState("");
 function clear(){setResult(null);setError("");}
 return <Card><h3>Sample financial decision</h3><p>No request or supporting evidence has been retrieved. Use synthetic amounts only. This preview is not an approval.</p><form className="fmr-finance-form" onSubmit={e=>{e.preventDefault();const r=reviewSampleDecision(decision,notes,requested,approved);setResult(r);setError(r?"":"Enter valid amounts and decision notes.");}}>
 <label htmlFor="finance-decision">Decision</label><select id="finance-decision" value={decision} onChange={e=>{setDecision(e.target.value);setApproved("");clear();}}><option value="approve">Approve</option><option value="reject">Reject</option><option value="return">Return for correction</option></select>
 <label htmlFor="finance-requested">Sample requested amount (RWF)</label><input id="finance-requested" required inputMode="decimal" value={requested} onChange={e=>{setRequested(e.target.value);clear();}}/>
 {decision==="approve"&&<><label htmlFor="finance-approved">Sample authorized amount (RWF)</label><input id="finance-approved" required inputMode="decimal" value={approved} onChange={e=>{setApproved(e.target.value);clear();}}/></>}
 <label htmlFor="finance-notes">Decision notes</label><textarea id="finance-notes" required maxLength={2000} value={notes} onChange={e=>{setNotes(e.target.value);clear();}}/><Button type="submit">Preview decision</Button></form>
 {error&&<Alert variant="error">{error}</Alert>}{result&&<section className="fmr-finance-preview" aria-label="Local decision preview"><p>Sample decision: {result.decision}</p><p>Requested: {money(result.requested)}</p>{result.approved!==null&&<p>Proposed authorization: {money(result.approved)}</p>}<p>{result.notes}</p><p role="status">Not saved or authorized.</p></section>}<Button disabled variant="secondary">Record decision unavailable</Button></Card>;
}
function Reconciliation(){
 const [approved,setApproved]=useState(""),[actual,setActual]=useState(""),[result,setResult]=useState(null),[error,setError]=useState("");
 return <Card><h3>Sample expense reconciliation</h3><p>No approved budget, receipt or payment has been retrieved. Enter synthetic amounts only.</p><form className="fmr-finance-form" onSubmit={e=>{e.preventDefault();const r=sampleVariance(approved,actual);setResult(r);setError(r?"":"Enter valid nonnegative RWF amounts.");}}>
 <label htmlFor="reconcile-approved">Approved amount (RWF)</label><input id="reconcile-approved" required inputMode="decimal" value={approved} onChange={e=>{setApproved(e.target.value);setResult(null);setError("");}}/>
 <label htmlFor="reconcile-actual">Actual expense (RWF)</label><input id="reconcile-actual" required inputMode="decimal" value={actual} onChange={e=>{setActual(e.target.value);setResult(null);setError("");}}/><Button type="submit">Calculate sample variance</Button></form>
 {error&&<Alert variant="error">{error}</Alert>}{result&&<section className="fmr-finance-preview"><p>Actual minus approved: {money(result.variance)}</p><p>{result.variance>0n?"Over budget":result.variance<0n?"Under budget":"On budget"} — sample only, not reconciled.</p></section>}<Button disabled variant="secondary">Record reconciliation unavailable</Button></Card>;
}
const budgetDescriptions={requests:"Submitted requests across authorized financial categories.",fuel:"Monthly fuel proposals and supporting vehicle-level cost evidence.",maintenance:"Repair estimates, vehicle references and requested spending authorization.",trips:"Journey budgets, trip references, accommodation, meals, other driver expense requests and supporting evidence."};
export function FinanceContent({section,onNavigate}){
 const heading=financeSections.find(s=>s.id===section)?.label||"Overview";
 return <section className="fmr-finance-workspace" aria-label={heading}><header><h2>{heading}</h2><p>Financial review workspace. Financial records and write services are not connected.</p></header>
 {section==="overview"&&<>
   <Alert variant="info" title="Financial records not retrieved">Budget submissions, approved amounts, expenditure and reconciliation records are unavailable. No balances or queue counts are inferred.</Alert>
   <WorkspaceActions title="Budget review" onNavigate={onNavigate} items={[
     {id:"requests",icon:"wallet",label:"Budget requests",description:"Review the planned consolidated request register."},
     {id:"fuel",icon:"fuel",label:"Fuel budgets",description:"Monthly proposals and vehicle allocation evidence."},
     {id:"maintenance",icon:"maintenance",label:"Maintenance budgets",description:"Vehicle-specific estimates and spending authorization."},
     {id:"trips",icon:"route",label:"Trip budgets and expenses",description:"Journey budgets, accommodation, meals and supporting evidence."},
   ]}/>
   <WorkspaceActions title="Financial controls" onNavigate={onNavigate} items={[
     {id:"decisions",icon:"check",label:"Financial decisions",description:"Preview approval, rejection or return for correction using sample data."},
     {id:"reconciliation",icon:"details",label:"Reconciliation",description:"Preview approved-versus-actual variance calculations."},
     {id:"messages",icon:"mail",label:"Communications",description:"Coordinate with Fleet Management when message services are connected."},
     {id:"reports",icon:"details",label:"Financial reports",description:"Review the planned reporting and export interface."},
   ]}/>
 </>}
 {Object.hasOwn(budgetDescriptions,section)&&<Card><h3>{heading} review queue</h3><p>{budgetDescriptions[section]} No records retrieved; this is not an empty queue.</p><div className="fmr-finance-register-fields" aria-label="Planned register fields">{["Request reference","Requested amount","Supporting evidence","Submission status","Request version"].map(label=><span key={label}>{label}</span>)}</div><p role="status">Not retrieved. Financial decisions must be linked to an authorized request version.</p><Button disabled>Retrieve requests unavailable</Button><Button variant="secondary" onClick={()=>onNavigate("decisions")}>Open decision preview</Button></Card>}
 {section==="decisions"&&<DecisionPreview/>}
 {section==="reconciliation"&&<Reconciliation/>}
 {section==="messages"&&<Card><h3>Fleet Management communications</h3><p>Conversation retrieval, recipient routing and message delivery are not connected. No messages have been sent.</p><Button disabled>Send message unavailable</Button></Card>}
 {section==="reports"&&<Card><h3>Financial reporting</h3><p>Budget utilization, expenditure history, payment records and exports are not connected. No totals are inferred.</p><Button disabled>Export report unavailable</Button></Card>}
 </section>;
}
export default function FinanceDashboard(){
 const [section,setSection]=useState("overview"),[identity,setIdentity]=useState("loading"),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
 const controller=new AbortController();let active=true;
 async function load(){try{const token=sessionStorage.getItem("token");if(!token)throw Error("Session unavailable");const response=await apiFetch("/auth/me",{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});if(!response.ok)throw Error("Profile unavailable");const profile=readDisplayProfile(await response.json());if(profile?.role!=="Finance Manager"||sessionStorage.getItem("token")!==token)throw Error("Role unavailable");if(active)setIdentity("ready");}catch{if(active)setIdentity("error");}}
 load();return()=>{active=false;controller.abort();};
 },[attempt]);
 return <DashboardLayout title="Finance Manager Dashboard" workspaceLabel="Financial operations" currentSection={financeSections.find(s=>s.id===section).label} navigation={close=><DashboardNavigation items={financeSections} active={section} disabled={identity!=="ready"} label="Finance navigation" onChange={id=>{setSection(id);close();}}/>}>
 {identity==="loading"&&<Alert variant="info">Verifying Finance account…</Alert>}
 {identity==="error"&&<Card><Alert variant="error">Finance account could not be verified. Sign in with an authorized Finance account.</Alert><Button variant="secondary" onClick={()=>{setIdentity("loading");setAttempt(v=>v+1);}}>Retry account verification</Button></Card>}
 {identity==="ready"&&<FinanceContent key={section} section={section} onNavigate={setSection}/>}
 </DashboardLayout>;
}

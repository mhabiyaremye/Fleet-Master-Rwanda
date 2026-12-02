import {useState} from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import {formatHundredths,savedDraftTotal} from "../fuel-planning/fuel-plan.js";
import {requestCategories,financialStages,validateFinancialPreview} from "./financial-request.js";
import "./financial-workspace.css";

const fresh=category=>({category,title:"",justification:"",reference:"",amount:"",vehicleId:""});
export default function FinancialWorkspace({vehicles=[],drafts=[],loading=false,ready=false,error="",onRefresh,onNavigate,busy=false,initialVehicleId=""}){
  const [draft,setDraft]=useState(()=>({...fresh("Maintenance"),vehicleId:vehicles.some(v=>String(v.vehicle_id)===String(initialVehicleId))?String(initialVehicleId):""}));
  const [preview,setPreview]=useState(null),[feedback,setFeedback]=useState("");
  const [selected,setSelected]=useState(null);
  const selectedDraft=ready?drafts.find(item=>item.proposal_id===selected):null;
  function change(field,value){setDraft(current=>({...current,[field]:value}));setPreview(null);setFeedback("");}
  function category(value){setDraft(fresh(value));setPreview(null);setFeedback("");}
  function review(event){event.preventDefault();const result=validateFinancialPreview(draft,vehicles);setPreview(result.ok?result.preview:null);setFeedback(result.ok?"":result.message);}
  return <section className="fmr-financial-workspace" aria-label="Financial requests">
    <header><h2>Financial requests</h2><p>Prepare operational budgets and review recorded fuel proposals independently of payment and expenditure.</p></header>
    <Alert variant="info" title="Financial approval service not connected">New requests are local previews only. Submission, Finance decisions, spending authorization and reconciliation are unavailable. Do not treat a preview as an approved budget.</Alert>
    <div className="fmr-financial-metrics">{["Awaiting Finance review","Approved budgets","Actual expenditure","Pending reconciliation"].map(label=><Card key={label}><h3>{label}</h3><p>Not connected</p></Card>)}</div>
    <Card><h3>Recorded fuel proposals</h3><p>Fuel drafts are stored through the existing Fuel Planning service. Recorded proposal status is not proof of payment or maintenance authorization.</p>
      <div className="fmr-financial-actions"><Button variant="secondary" disabled={busy||loading} onClick={onRefresh}>Refresh fuel proposals</Button><Button variant="secondary" disabled={busy} onClick={()=>onNavigate("fuel-planning")}>Open Fuel Planning</Button></div>
      {loading&&<p role="status">Loading fuel proposals…</p>}{error&&<Alert variant="error">{error}</Alert>}
      {ready&&!loading&&drafts.length===0&&<p>No fuel proposals returned.</p>}
      {ready&&drafts.map(item=><article className="fmr-financial-record" key={item.proposal_id}><div><h4>Proposal #{item.proposal_id} · {item.budget_month.slice(0,7)}</h4><p>{formatHundredths(savedDraftTotal(item.items))} RWF</p><StatusBadge variant="neutral">{item.status}</StatusBadge></div><Button variant="secondary" disabled={busy} onClick={()=>setSelected(item.proposal_id)}>Review proposal</Button></article>)}
      {selectedDraft&&<section className="fmr-financial-preview" aria-label="Selected fuel proposal"><h4>Proposal #{selectedDraft.proposal_id}</h4><p>{selectedDraft.justification}</p><p>Recorded status: {selectedDraft.status}</p><p>{formatHundredths(savedDraftTotal(selectedDraft.items))} RWF</p><Button variant="secondary" onClick={()=>setSelected(null)}>Close proposal</Button><Button variant="secondary" disabled>Submit to Finance unavailable</Button></section>}
    </Card>
    <Card><h3>Prepare financial request</h3><p>Fuel requests are prepared in Fuel Planning to preserve existing vehicle-level calculations.</p>
      <form onSubmit={review} className="fmr-financial-form"><fieldset disabled={busy}>
        <label htmlFor="financial-category">Category</label><select id="financial-category" value={draft.category} onChange={e=>category(e.target.value)}>{requestCategories.map(value=><option key={value}>{value}</option>)}</select>
        <label htmlFor="financial-title">Request title</label><input id="financial-title" required maxLength={120} value={draft.title} onChange={e=>change("title",e.target.value)}/>
        <label htmlFor="financial-vehicle">Vehicle {draft.category==="Maintenance"?"(required)":"(optional)"}</label><select id="financial-vehicle" required={draft.category==="Maintenance"} value={draft.vehicleId} onChange={e=>change("vehicleId",e.target.value)}><option value="">Select vehicle</option>{vehicles.map(v=><option key={v.vehicle_id} value={String(v.vehicle_id)}>{v.plate_number}</option>)}</select>
        <label htmlFor="financial-reference">Related record reference (optional)</label><input id="financial-reference" maxLength={100} value={draft.reference} onChange={e=>change("reference",e.target.value)}/>
        <label htmlFor="financial-amount">Requested amount (RWF)</label><input id="financial-amount" inputMode="decimal" required value={draft.amount} onChange={e=>change("amount",e.target.value)}/>
        <label htmlFor="financial-justification">Operational justification</label><textarea id="financial-justification" required maxLength={2000} rows={4} value={draft.justification} onChange={e=>change("justification",e.target.value)}/>
        <Button type="submit">Preview financial request</Button>
      </fieldset></form>
      {feedback&&<Alert variant="error">{feedback}</Alert>}
      {preview&&<section className="fmr-financial-preview" aria-label="Local financial preview"><h4>{preview.title}</h4><p>{preview.category} · {formatHundredths(preview.amount)} RWF</p><p>{preview.justification}</p>{preview.vehicleId!==null&&<p>Vehicle reference: {preview.vehicleId}</p>}{preview.reference&&<p>Unverified reference: {preview.reference}</p>}<p role="status">Not saved or submitted.</p></section>}
      <Button variant="secondary" disabled>Submit financial request unavailable</Button>
    </Card>
    <Card><h3>Financial lifecycle</h3><p>Planned workflow states, not actual request decisions.</p><div className="fmr-financial-stages">{financialStages.map(stage=><div key={stage}><strong>{stage}</strong><p>Not connected</p></div>)}</div><p>Finance decisions, supporting evidence, approved amounts, payments and actual cost reconciliation require authorized backend services.</p></Card>
  </section>;
}

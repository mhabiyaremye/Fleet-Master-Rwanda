import {useState} from "react";
import Card from "../../../shared/components/Card.jsx";
import StatCard from "../../../shared/components/StatCard.jsx";
import DataTable from "../../../shared/components/DataTable.jsx";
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
  const [query,setQuery]=useState(""),[statusFilter,setStatusFilter]=useState("all");
  const recordsReady=ready&&!loading&&!error;
  const selectedDraft=recordsReady?drafts.find(item=>item.proposal_id===selected):null;
  const draftRecords=drafts.filter(item=>item.status==="draft");
  const draftValue=draftRecords.reduce((sum,item)=>sum+savedDraftTotal(item.items),0n);
  const filtered=drafts.filter(item=>(statusFilter==="all"||item.status===statusFilter)&&("Proposal #"+item.proposal_id+" "+item.budget_month.slice(0,7)).toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>b.budget_month.localeCompare(a.budget_month)||b.proposal_id-a.proposal_id);
  function change(field,value){setDraft(current=>({...current,[field]:value}));setPreview(null);setFeedback("");}
  function category(value){setDraft(fresh(value));setPreview(null);setFeedback("");}
  function review(event){event.preventDefault();const result=validateFinancialPreview(draft,vehicles);setPreview(result.ok?result.preview:null);setFeedback(result.ok?"":result.message);}
  return <section className="fmr-financial-workspace" aria-label="Financial requests">
    <header><h2>Financial requests</h2><p>Prepare operational budgets and review recorded fuel proposals independently of payment and expenditure.</p></header>
    <Alert variant="info" title="Financial approval service not connected">New requests are local previews only. Submission, Finance decisions, spending authorization and reconciliation are unavailable. Do not treat a preview as an approved budget.</Alert>
    <div className="fmr-financial-metrics">
      <StatCard icon="details" label="Recorded fuel proposals" value={recordsReady?drafts.length:null}/>
      <StatCard icon="wallet" label="Recorded fuel drafts" value={recordsReady?draftRecords.length:null}/>
      <StatCard icon="wallet" label="Estimated fuel draft value" value={recordsReady?formatHundredths(draftValue)+" RWF":null} variant="info"/>
    </div>
    <Card><h3>Recorded fuel proposals</h3><p>Fuel drafts are stored through the existing Fuel Planning service. Recorded proposal status is not proof of payment or maintenance authorization.</p>
      <div className="fmr-financial-actions"><Button variant="secondary" disabled={busy||loading} onClick={onRefresh}>Refresh fuel proposals</Button><Button variant="secondary" disabled={busy} onClick={()=>onNavigate("fuel-planning")}>Open Fuel Planning</Button></div>
      {loading&&<p role="status">Loading fuel proposals…</p>}{error&&<Alert variant="error">{error}</Alert>}
      {recordsReady&&drafts.length===0&&<p>No fuel proposals returned.</p>}
      {recordsReady&&drafts.length>0&&<>
        <div className="fmr-financial-filters"><label>Search proposals<input type="search" placeholder="Reference or budget month" value={query} onChange={e=>{setQuery(e.target.value);setSelected(null);}}/></label><label>Recorded status<select value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setSelected(null);}}><option value="all">All statuses</option>{["draft","submitted","approved","rejected"].map(status=><option key={status} value={status}>{status}</option>)}</select></label></div>
        {filtered.length===0?<p role="status">No matching proposals.</p>:<DataTable layout="records" key={JSON.stringify([query,statusFilter])} label="Financial request register" rows={filtered} rowKey={item=>item.proposal_id} columns={[
          {id:"reference",label:"Reference",render:item=><strong>Proposal #{item.proposal_id}</strong>},
          {id:"category",label:"Category",render:()=>"Fuel"},
          {id:"month",label:"Budget month",render:item=>item.budget_month.slice(0,7)},
          {id:"vehicles",label:"Included vehicles",render:item=>item.items.filter(i=>i.is_included).length},
          {id:"amount",label:"Estimated value",render:item=><span className="fmr-financial-amount">{formatHundredths(savedDraftTotal(item.items))} RWF</span>},
          {id:"status",label:"Recorded status",render:item=><StatusBadge variant="neutral">{item.status}</StatusBadge>},
          {id:"action",label:"Actions",render:item=><Button size="sm" variant="secondary" disabled={busy} onClick={()=>setSelected(item.proposal_id)}>Review proposal</Button>},
        ]}/>}
      </>}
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
    <Card><h3>Financial lifecycle</h3><p>Planned workflow states, not actual request decisions.</p><p className="fmr-financial-lifecycle">{financialStages.join(" · ")}</p><p>Finance decisions, supporting evidence, approved amounts, payments and actual cost reconciliation require authorized backend services.</p></Card>
  </section>;
}

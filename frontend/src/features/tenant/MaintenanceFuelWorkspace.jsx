import {useEffect,useRef,useState} from "react";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";

function Field({label,name,type="text",required=true,...rest}){return <label>{label}<input name={name} type={type} required={required} {...rest}/></label>;}
function Form({label,busy,submit,children}){return <form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();submit(Object.fromEntries(new FormData(e.currentTarget)));}}><fieldset disabled={busy}>{children}<Button type="submit">{label}</Button></fieldset></form>;}
function VehicleSelect({vehicles,name="vehicle_id"}){return <label>Vehicle<select name={name} required defaultValue=""><option value="">Select vehicle</option>{vehicles.map(v=><option key={v.vehicle_id} value={v.vehicle_id}>{v.plate_number} · {v.status}</option>)}</select></label>;}
function Decision({label,busy,submit,amount}){return <Form label={label} busy={busy} submit={x=>submit({decision:x.decision,decision_note:x.note,...(amount!==undefined&&x.decision==="approved"?{approved_amount:x.amount}:{})})}><label>Decision<select name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label>{amount!==undefined&&<Field label="Approved amount (RWF)" name="amount" defaultValue={amount} required={false}/>}<Field label="Decision note" name="note" maxLength={2000}/></Form>;}
export default function MaintenanceFuelWorkspace({section,role,vehicles,call}){
 const fuel=section==="fuel"||section==="fuel-planning",fleet=role==="Fleet Manager";
 const [records,setRecords]=useState(null),[selected,setSelected]=useState(""),[detail,setDetail]=useState(null),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[energy,setEnergy]=useState("diesel"),[fuelItems,setFuelItems]=useState([]);
 const locked=useRef(false);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  async function load(){try{
   const data=await call(fuel?"/fuel-budgets?limit=100":"/maintenance/budgets?limit=100",{signal:controller.signal});
   let extra=null;
   if(selected)extra=fuel?(await call("/fuel-budgets/"+selected,{signal:controller.signal})).proposal:(await call("/vehicles/"+selected+"/maintenance?limit=100",{signal:controller.signal}));
   if(active){setRecords(data);setDetail(extra);}
  }catch(e){if(active)setError(e.message);}}
  load();return()=>{active=false;controller.abort();};
 },[call,fuel,selected,revision]);
 function refresh(){setRecords(null);setDetail(null);setError("");setRevision(v=>v+1);}
 async function run(path,body){if(locked.current)return;locked.current=true;setBusy(true);setError("");setNotice("");try{await call(path,{method:"POST",body});setNotice("Operation recorded.");refresh();}catch(e){setError(e.message+" Refresh before retrying.");}finally{locked.current=false;setBusy(false);}}
 function select(value){setSelected(value);setDetail(null);setError("");}
 const vehicle=vehicles.find(v=>String(v.vehicle_id)===selected);
 return <section aria-label={fuel?"Fuel budgets":"Maintenance operations"}>
 {error&&<Alert variant="error">{error}</Alert>}{notice&&<Alert variant="success">{notice}</Alert>}
 <Button variant="secondary" disabled={busy} onClick={refresh}>Refresh financial records</Button>
 {records?.nextCursor!=null&&<Alert variant="warning">First 100 records shown.</Alert>}
 {fuel&&fleet&&<Card><h3>Prepare fuel allocation</h3><p>Build a multi-vehicle draft. Costs are recalculated by the server.</p>
 <Form label="Add allocation" busy={busy} submit={x=>{if(fuelItems.some(i=>i.vehicle_id===x.vehicle_id)){setError("Vehicle already included.");return;}setFuelItems(v=>[...v,{vehicle_id:x.vehicle_id,energy_type:energy,is_included:true,requested_litres:x.litres||"0",price_per_litre:x.fuelPrice||"0",requested_kwh:x.kwh||"0",price_per_kwh:x.electricPrice||"0"}]);}}><VehicleSelect vehicles={vehicles}/><label>Energy type<select value={energy} onChange={e=>setEnergy(e.target.value)}>{["diesel","petrol","electric","hybrid"].map(x=><option key={x}>{x}</option>)}</select></label>{energy!=="electric"&&<><Field label="Litres" name="litres" inputMode="decimal"/><Field label="Price per litre (RWF)" name="fuelPrice" inputMode="decimal"/></>}{["electric","hybrid"].includes(energy)&&<><Field label="kWh" name="kwh" inputMode="decimal"/><Field label="Price per kWh (RWF)" name="electricPrice" inputMode="decimal"/></>}</Form>
 {fuelItems.map(i=><p key={i.vehicle_id}>Vehicle {i.vehicle_id} · {i.energy_type} · {i.requested_litres} L · {i.requested_kwh} kWh <Button variant="secondary" disabled={busy} onClick={()=>setFuelItems(v=>v.filter(x=>x.vehicle_id!==i.vehicle_id))}>Remove allocation</Button></p>)}
 {fuelItems.length>0&&<Form label="Save fuel draft" busy={busy} submit={x=>run("/fuel-budgets",{budget_month:x.month,justification:x.note,items:fuelItems})}><Field label="Budget month" name="month" type="month"/><Field label="Justification" name="note" maxLength={2000}/></Form>}
 </Card>}
 {fuel&&records?.proposals?.map(p=><Card key={p.proposal_id}><h3>Fuel proposal {p.proposal_id}</h3><p>{String(p.budget_month).slice(0,7)} · {p.total} RWF · {p.status}</p><p>{p.justification}</p><Button variant="secondary" disabled={busy} onClick={()=>select(String(p.proposal_id))}>View allocations</Button>{fleet&&p.status==="draft"&&<Button disabled={busy} onClick={()=>run("/fuel-budgets/"+p.proposal_id+"/submit",{})}>Submit fuel budget</Button>}{!fleet&&p.status==="submitted"&&<Decision busy={busy} label="Record fuel decision" submit={x=>run("/fuel-budgets/"+p.proposal_id+"/decision",x)}/>}</Card>)}
 {fuel&&detail&&<Card><h3>Proposal {detail.proposal_id} allocations</h3>{detail.items.map(i=><p key={i.vehicle_id}>Vehicle {i.vehicle_id} · {i.energy_type} · {i.estimated_cost} RWF</p>)}</Card>}
 {!fuel&&fleet&&<><Card><h3>Request maintenance budget</h3><Form label="Submit maintenance budget" busy={busy} submit={x=>run("/maintenance/budgets",x)}><VehicleSelect vehicles={vehicles}/><Field label="Requested amount (RWF)" name="requested_amount" inputMode="decimal"/><Field label="Repair justification" name="justification" maxLength={2000}/></Form></Card>
 <Card><h3>Vehicle maintenance and safety</h3><label>Vehicle<select value={selected} disabled={busy} onChange={e=>select(e.target.value)}><option value="">Select vehicle</option>{vehicles.map(v=><option key={v.vehicle_id} value={v.vehicle_id}>{v.plate_number} · {v.status}</option>)}</select></label>{vehicle&&["available","in use"].includes(vehicle.status)&&<Form label="Withdraw unsafe vehicle" busy={busy} submit={x=>run("/vehicles/"+selected+"/withdraw",x)}><Field label="Safety reason" name="reason" maxLength={2000}/></Form>}{detail?.records?.map(m=><div key={m.maintenance_id}><h4>Maintenance {m.maintenance_id}</h4><p>{m.status} · {m.cost} RWF · {m.description}</p>{m.status==="in progress"&&<Form label="Record maintenance completion" busy={busy} submit={x=>run("/vehicles/"+selected+"/maintenance/"+m.maintenance_id+"/complete",{...x,invoice_reference:x.invoice_reference||null})}><Field label="Odometer" name="odometer_reading" type="number" min="0"/><Field label="Actual cost (RWF)" name="actual_cost"/><Field label="Completion note" name="completion_note" maxLength={2000}/><Field label="Invoice reference" name="invoice_reference" required={false} maxLength={200}/></Form>}{m.status==="completed"&&!m.ready_confirmed_at&&<Form label="Confirm vehicle readiness" busy={busy} submit={x=>run("/vehicles/"+selected+"/maintenance/"+m.maintenance_id+"/ready",{readiness_note:x.note,safety_confirmed:x.safety==="on"})}><Field label="Readiness note" name="note" maxLength={2000}/><label><input name="safety" type="checkbox" required/> Safety verified</label></Form>}</div>)}</Card></>}
 {!fuel&&records?.requests?.map(r=><Card key={r.request_id}><h3>Maintenance request {r.request_id}</h3><p>Vehicle {r.vehicle_id} · {r.requested_amount} RWF · {r.status}</p><p>{r.justification}</p>{r.approved_amount&&<p>Approved: {r.approved_amount} RWF</p>}
 {!fleet&&r.status==="submitted"&&<Decision label="Record maintenance decision" busy={busy} amount={r.requested_amount} submit={x=>run("/maintenance/budgets/"+r.request_id+"/decision",x)}/>}
 {fleet&&r.status==="approved"&&!r.maintenance_id&&<Form label="Start authorized maintenance" busy={busy} submit={x=>run("/vehicles/"+r.vehicle_id+"/maintenance/start",{requestId:r.request_id,...x})}><Field label="Starting odometer" name="odometer_reading" type="number" min="0"/></Form>}
 {r.maintenance_id&&<p>Maintenance {r.maintenance_id} · {r.maintenance_status} · Declared cost {r.declared_cost} RWF</p>}
 {!fleet&&r.maintenance_status==="completed"&&!r.reconciled&&<Form label="Record maintenance reconciliation" busy={busy} submit={x=>run("/vehicles/"+r.vehicle_id+"/maintenance/"+r.maintenance_id+"/reconcile",x)}><p>Invoice: {r.invoice_reference||"None recorded"}. This is financial review, not payment.</p><label>Decision<select name="decision"><option value="accepted">Accept</option><option value="disputed">Dispute</option></select></label><Field label="Review note" name="review_note" maxLength={2000}/></Form>}
 {r.reconciled&&<p>Financial review recorded.</p>}</Card>)}
 {records&&!(fuel?records.proposals:records.requests)?.length&&<p>No budget records returned.</p>}
 </section>;
}

import {useState} from "react";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {tripExpenseCategories,reviewTripExpense} from "../fleet/trips/trip-expenses.js";
export default function TripExpensePreparation(){
 const [draft,setDraft]=useState({tripReference:"",category:"Accommodation",date:"",amount:"",description:""});
 const [preview,setPreview]=useState(null),[error,setError]=useState("");
 function change(key,value){setDraft(d=>({...d,[key]:value}));setPreview(null);setError("");}
 return <Card><h3>Trip expense request</h3><Alert variant="info">Assigned trip retrieval and expense submission are not connected. Use sample references only. No request is sent to Fleet or Finance.</Alert>
 <form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();const result=reviewTripExpense(draft);setPreview(result);setError(result?"":"Enter valid sample trip expense details.");}}>
 <label htmlFor="expense-trip-reference">Sample trip reference (unverified)</label><input id="expense-trip-reference" required maxLength={100} value={draft.tripReference} onChange={e=>change("tripReference",e.target.value)}/>
 <label htmlFor="expense-category">Expense category</label><select id="expense-category" value={draft.category} onChange={e=>change("category",e.target.value)}>{tripExpenseCategories.map(c=><option key={c}>{c}</option>)}</select>
 <label htmlFor="expense-date">Expense date</label><input id="expense-date" type="date" required value={draft.date} onChange={e=>change("date",e.target.value)}/>
 <label htmlFor="driver-expense">Requested amount (RWF)</label><input id="driver-expense" inputMode="decimal" required value={draft.amount} onChange={e=>change("amount",e.target.value)}/>
 <label htmlFor="expense-justification">Operational justification</label><textarea id="expense-justification" maxLength={2000} required value={draft.description} onChange={e=>change("description",e.target.value)}/>
 <Button type="submit">Preview expense request</Button></form>
 {error&&<Alert variant="error">{error}</Alert>}
 {preview&&<section className="fmr-driver-local-preview" aria-label="Local expense preview"><h4>{preview.category}</h4><p>Unverified trip: {preview.tripReference} · {preview.date}</p><p>{preview.amount} RWF</p><p>{preview.description}</p><p>Not saved or submitted.</p></section>}
 <p>Planned routing: Fleet Manager operational review, then Finance Manager approval. Supporting evidence upload and expense tracking require backend services.</p><Button variant="secondary" disabled>Submit expense unavailable</Button></Card>;
}

import {useEffect,useRef,useState} from "react";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {apiFetch} from "../../services/api.js";
import {tenantRequest} from "./tenant-client.js";
import {historyPath,parseHistory} from "./employee-history.ts";
const labels={assignments:"Assignment history",trips:"Trip history",audit:"Membership audit history"};
const initial=k=>k==="audit"?"-1":"0";
const actions={approve:"Membership approved",reject:"Membership rejected",deactivate:"Membership deactivated",reactivate:"Membership reactivated"};
export default function EmployeeHistory({organizationId,membershipId}){
 const [kind,setKind]=useState(null),[cursors,setCursors]=useState([]),[page,setPage]=useState(null),[error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 const [limit,setLimit]=useState(15);
 const generation=useRef(0);
 const after=cursors.at(-1);
 useEffect(()=>{
  if(!kind)return;
  const controller=new AbortController(),token=sessionStorage.getItem("token");
  let active=true;
  const requestGeneration=generation.current;
  const current=()=>active&&generation.current===requestGeneration;
  tenantRequest(apiFetch,token,historyPath(membershipId,kind,after,limit),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])})
   .then(value=>{
    if(!current())return;
    if(sessionStorage.getItem("token")!==token)throw Error("Session changed");
    setPage(parseHistory(value,organizationId,membershipId,kind,after,limit));
   })
   .catch(()=>{if(current()){setPage(null);setError("Historical records unavailable. Refresh or sign in again.");}});
  return ()=>{active=false;controller.abort();};
 },[organizationId,membershipId,kind,after,limit,attempt]);
 function reset(){generation.current++;setPage(null);setError("");}
 function open(k){if(kind===k&&cursors.length===1)return;reset();setKind(k);setCursors([initial(k)]);}
 function change(next){reset();setCursors(next);}
 function resize(value){if(value===limit)return;reset();setLimit(value);setCursors([initial(kind)]);}
 return <Card className="fmr-tenant-record"><h3>Historical records</h3><p>Read-only records for this organization. Membership history does not determine assignment eligibility.</p>
 <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{Object.entries(labels).map(([k,label])=><Button key={k} variant="secondary" aria-pressed={kind===k} onClick={()=>open(k)}>{label}</Button>)}</div>
 {kind&&<section aria-label={labels[kind]} data-history-kind={kind} style={{overflowWrap:"anywhere"}}><h4>{labels[kind]}</h4><label>History records per page <select name="historyPageSize" value={limit} onChange={e=>resize(Number(e.target.value))}>{[1,15,50].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 {error&&<Alert variant="error">{error}</Alert>}{!page&&!error&&<p role="status">Loading historical records…</p>}
 {page&&<>{page.rows.length===0?<p role="status">No historical records recorded.</p>:<div className="fmr-tenant-records">{page.rows.map(r=><article key={r.cursor} data-history-cursor={r.cursor} style={{borderBlockStart:"1px solid currentColor",paddingBlock:"8px"}}>
 {kind==="assignments"?<><strong>Assignment #{r.cursor} · Vehicle #{r.vehicleId}</strong><p>Assigned: {r.assignedAt}</p><p>Unassigned: {r.unassignedAt??"Open assignment"}</p><p>Reason: {r.reason??"Not recorded"}</p></>:kind==="trips"?<><strong>Trip #{r.cursor} · {r.status}</strong><p>{r.purpose}</p><p>{r.origin} → {r.destination}</p><p>{r.departureDate} to {r.returnDate} · Vehicle #{r.vehicleId} · Assignment #{r.assignmentId}</p></>:<><strong>{actions[r.action]}</strong><p>{r.previousStatus} → {r.nextStatus}</p><p>Administrator membership #{r.actorMembershipId} · {r.occurredAt}</p><p>Role: {r.previousRole??"Not assigned"} → {r.nextRole??"Not assigned"}</p>{r.revokedSessions!==null&&<p>Revoked sessions: {r.revokedSessions}</p>}</>}
 </article>)}</div>}</>}
 <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}><Button variant="secondary" disabled={cursors.length===1} onClick={()=>change(cursors.slice(0,-1))}>Previous history page</Button><span>History page {cursors.length}</span><Button variant="secondary" disabled={!page||page.nextCursor===null} onClick={()=>{if(page?.nextCursor!=null)change([...cursors,page.nextCursor]);}}>Next history page</Button></div>
 <Button variant="secondary" onClick={()=>{reset();setAttempt(x=>x+1);}}>Refresh history</Button></section>}
 </Card>;
}

import {useEffect,useRef,useState} from "react";
import {apiFetch} from "../../../services/api.js";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Input from "../../../shared/components/Input.jsx";
import Select from "../../../shared/components/Select.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Feedback from "../../../shared/components/Feedback.jsx";
import Dialog from "../../../shared/components/Dialog.jsx";
const roles=["Driver","Fleet Manager","Finance Manager"];
const deliveryLabels=Object.freeze({not_queued:"Not queued",queued:"Queued — not sent",claimed:"Claimed — outcome pending",simulated_delivered:"Delivered to test mailbox",blocked:"Blocked — not sent",unconfirmed:"Outcome unconfirmed"});
function deliveryDate(value){return value===null||typeof value==="string"&&Number.isFinite(Date.parse(value));}
function validDelivery(r){
 if(typeof r.renewalEligible!=="boolean"||!deliveryDate(r.supersededAt)||!(r.renewedFromId===null||uuid.test(r.renewedFromId)))return false;
 if(!Object.hasOwn(deliveryLabels,r.deliveryStatus)||![r.deliveryQueuedAt,r.deliveryClaimedAt,r.deliveryFinishedAt].every(deliveryDate))return false;
 const q=r.deliveryQueuedAt!==null,c=r.deliveryClaimedAt!==null,f=r.deliveryFinishedAt!==null;
 if(r.deliveryStatus==="not_queued")return !q&&!c&&!f;
 if(r.deliveryStatus==="queued")return q&&!c&&!f;
 if(r.deliveryStatus==="claimed")return q&&c&&!f;
 return q&&c&&f;
}
function DeliveryStatus({record}){
 const last=record.deliveryFinishedAt??record.deliveryClaimedAt??record.deliveryQueuedAt;
 return <div className="tw:mt-2 tw:space-y-1">
  <p>Delivery: <strong data-invitation-delivery-status={record.deliveryStatus}>{deliveryLabels[record.deliveryStatus]}</strong></p>
  {last&&<p className="tw:text-sm">Delivery updated: {new Date(last).toLocaleString()}</p>}
  {["claimed","unconfirmed"].includes(record.deliveryStatus)&&<p className="tw:text-sm">Do not repeat delivery without confirming the previous attempt.</p>}
  {record.deliveryStatus==="simulated_delivered"&&<p className="tw:text-sm">Synthetic mailbox only. No real email was sent.</p>}
 </div>;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
async function request(path,method="GET",body,signal){
 const token=sessionStorage.getItem("token");
 const response=await apiFetch("/api/tenant/invitations"+path,{method,headers:{Authorization:"Bearer "+token,...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",signal:signal??AbortSignal.timeout(15000)});
 if(response.status===404&&method==="GET")return null;
 if(!response.ok){const e=Error("Invitation request unsuccessful.");e.known=[400,401,403,404,409].includes(response.status);throw e;}
 const result=await response.json();
 if(result?.success!==true||result.invitation?.ok!==true)throw Error("Invitation response invalid.");
 return result.invitation;
}
export default function InvitationManagement({organizationId}){
 const [page,setPage]=useState(null),[open,setOpen]=useState(false),[cursors,setCursors]=useState([null]),[attempt,setAttempt]=useState(0);
 const [email,setEmail]=useState(""),[employeeId,setEmployeeId]=useState(""),[role,setRole]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(null);
 const inFlight=useRef(false),marker="fmr.invitation.unconfirmed:"+organizationId;
 const after=cursors.at(-1);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  request(after?"?after="+encodeURIComponent(after):"","GET",undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])).then(result=>{
   if(!active||result===null)return;
   if(result.organizationId!==organizationId||typeof result.renewalEnabled!=="boolean"||!Array.isArray(result.rows)||result.rows.length>25||
   result.rows.some(r=>!uuid.test(r.invitationId)||!roles.includes(r.role)||!["pending","expired","revoked","accepted"].includes(r.status)||typeof r.email!=="string"||typeof r.employeeId!=="string"||!Number.isFinite(Date.parse(r.expiresAt))||!validDelivery(r))||
   !(result.nextCursor===null||uuid.test(result.nextCursor)))throw Error("Invalid invitation register.");
   setPage(result);
  }).catch(()=>{if(active)setError("Invitation records unavailable. Refresh the workspace.");});
  return ()=>{active=false;controller.abort();};
 },[organizationId,after,attempt]);
 function refresh(){setPage(null);setAttempt(n=>n+1);}
 async function mutate(action){
  if(inFlight.current)return;
  let raw;try{raw=sessionStorage.getItem(marker);}catch{setError("Safe invitation operation unavailable.");return;}
  if(raw!==null){setError("An earlier invitation operation is unconfirmed. Contact an administrator; do not repeat it.");return;}
  inFlight.current=true;setBusy(true);setError("");setNotice("");
  try{
   sessionStorage.setItem(marker,action);
   const result=await request(action==="issue"?"":"/"+confirm.id+"/"+action,"POST",action==="issue"?{email,employeeId,role}:{});
   if(result?.organizationId!==organizationId||!uuid.test(result.invitationId)||(action==="revoke"&&(result.invitationId!==confirm.id||result.status!=="revoked"))||(action==="renew"&&(result.previousId!==confirm.id||result.invitationId===confirm.id||result.deliveryStatus!=="queued"||Object.hasOwn(result,"secret"))))throw Error("Invalid invitation outcome.");
   sessionStorage.removeItem(marker);
   setConfirm(null);if(action==="issue"){setEmail("");setEmployeeId("");setRole("");}
   setNotice(action==="issue"?"Test invitation recorded. No email was sent.":action==="renew"?"Replacement invitation queued. No email was sent.":"Invitation revoked.");
   setCursors([null]);refresh();
  }catch(e){
   if(e.known){sessionStorage.removeItem(marker);setError("Invitation operation rejected. Refresh records and check the submitted details.");}
   else setError("Invitation outcome unconfirmed. Do not repeat it. Contact an administrator to reconcile the record.");
  }finally{inFlight.current=false;setBusy(false);}
 }
 if(!page&&!open)return null;
 return <Card>
  <h3>Employee invitations</h3>
  {!open?<Button variant="secondary" onClick={()=>setOpen(true)}>Manage test invitations</Button>:<>
   <p>Disposable integration only. Invitation and delivery states are separate. This environment can record test delivery outcomes, but cannot send real employee email.</p>
   <Button variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Close invitation management</Button>
   <Alert variant="error">{error}</Alert><Feedback message={notice} clear={setNotice}/>
   <form className="tw:grid tw:gap-4 tw:max-w-xl" onSubmit={e=>{e.preventDefault();mutate("issue");}}>
    <Input label="Employee email" name="invitationEmail" type="email" required maxLength={254} value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/>
    <Input label="Employee ID" name="invitationEmployeeId" required maxLength={128} value={employeeId} disabled={busy} onChange={e=>setEmployeeId(e.target.value)}/>
    <Select label="Requested operational role" name="invitationRole" required value={role} disabled={busy} onChange={e=>setRole(e.target.value)}><option value="">Select role</option>{roles.map(r=><option key={r}>{r}</option>)}</Select>
    <Button type="submit" disabled={busy}>Create test invitation</Button>
   </form>
   <Button variant="secondary" disabled={busy} onClick={refresh}>Refresh invitations</Button>
   {!page?<p role="status">Loading invitations…</p>:<>{page.rows.length===0?<p role="status">No invitations recorded.</p>:<div className="tw:grid tw:gap-4">{page.rows.map(r=><Card key={r.invitationId} className="tw:min-w-0 tw:break-words"><h4>{r.employeeId}</h4><p>{r.email} · {r.role}</p><p>Status: <span data-invitation-status>{r.status}</span></p><p>Expires: {new Date(r.expiresAt).toLocaleString()}</p><DeliveryStatus record={r}/>{r.supersededAt&&<p>Replaced on {new Date(r.supersededAt).toLocaleString()}</p>}{r.renewedFromId&&<p className="tw:text-sm">Replacement invitation</p>}{r.status==="pending"&&<Button variant="danger" disabled={busy} onClick={()=>setConfirm({id:r.invitationId,action:"revoke"})}>Revoke invitation</Button>}{page.renewalEnabled&&r.renewalEligible&&<Button variant="secondary" disabled={busy} onClick={()=>setConfirm({id:r.invitationId,action:"renew"})}>Renew test invitation</Button>}</Card>)}</div>}
   <div className="tw:flex tw:flex-wrap tw:gap-2"><Button variant="secondary" disabled={busy||cursors.length===1} onClick={()=>{setPage(null);setCursors(c=>c.slice(0,-1));}}>Previous invitations</Button><Button variant="secondary" disabled={busy||page.nextCursor===null} onClick={()=>{setPage(null);setCursors(c=>[...c,page.nextCursor]);}}>Next invitations</Button></div></>}
   {confirm&&<Dialog title={confirm.action==="renew"?"Renew expired invitation?":"Revoke employee invitation?"} busy={busy} onClose={()=>setConfirm(null)}><p>{confirm.action==="renew"?"A fresh test invitation will be queued with a 24-hour expiry. The old invitation remains expired. No real email is sent.":"This prevents use of the invitation. Employee memberships are unchanged."}</p><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</Button><Button variant={confirm.action==="renew"?"primary":"danger"} disabled={busy} onClick={()=>mutate(confirm.action)}>{confirm.action==="renew"?"Confirm renewal":"Confirm revocation"}</Button></Dialog>}
  </>}
 </Card>;
}

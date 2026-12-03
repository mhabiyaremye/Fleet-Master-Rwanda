import {useEffect,useRef,useState} from "react";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {apiFetch} from "../../services/api.js";
import {documentTypes,validateSampleDocument} from "../fleet/documents/document-policy.js";
import "../fleet/documents/documents.css";

function Register({kind,busy,onSubmit}){
 return <Card><h3>Register {kind} document details</h3><form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();const x=Object.fromEntries(new FormData(e.currentTarget));onSubmit({...x,issued_date:x.issued_date||null,expiry_date:x.expiry_date||null});}}>
 <fieldset disabled={busy}><label>Document type<select name="document_type">{documentTypes[kind].map(t=><option key={t}>{t}</option>)}</select></label>
 <label>Document reference<input name="document_reference" required maxLength={200}/></label><label>Issue date<input name="issued_date" type="date"/></label><label>Expiry date (required for insurance, inspection and driving licence)<input name="expiry_date" type="date"/></label><Button type="submit">Register document</Button></fieldset></form></Card>;
}
function Upload({busy,onSubmit}){
 const [file,setFile]=useState(null),[error,setError]=useState("");
 return <form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();if(!validateSampleDocument(file)){setError("Select a matching PDF, JPEG or PNG, up to 10 MiB.");return;}onSubmit(file);}}>
 <label>Private file<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]||null);setError("");}}/></label>
 {error&&<Alert variant="error">{error}</Alert>}<Button type="submit" disabled={busy||!file}>Upload to quarantine</Button></form>;
}
export default function TenantDocuments({role,profile,vehicles,drivers,call}){
 const fleet=role==="Fleet Manager";
 const [kind,setKind]=useState(fleet?"vehicle":"driver"),[selection,setSelection]=useState(""),[records,setRecords]=useState(null),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const locked=useRef(false),ownerId=fleet?selection:profile.membershipId;
 const path="/documents/"+kind+"/"+ownerId;
 useEffect(()=>{
  if(!ownerId)return;
  const controller=new AbortController();let active=true;
  async function load(){try{const data=await call(path+"?limit=100",{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});if(!Array.isArray(data.documents))throw Error("Invalid document register.");if(active)setRecords(data);}catch(e){if(active)setError(e.message);}}
  load();return()=>{active=false;controller.abort();};
 },[call,path,ownerId,revision]);
 function refresh(){setRecords(null);setError("");setRevision(x=>x+1);}
 function choose(next){setKind(next);setSelection("");setRecords(null);setError("");setNotice("");}
 async function run(work){if(locked.current)return;locked.current=true;setBusy(true);setError("");setNotice("");try{await work();setNotice("Operation recorded.");refresh();}catch(e){setError(e.message+" Refresh records before retrying.");}finally{locked.current=false;setBusy(false);}}
 function upload(d,file){return run(async()=>{const response=await apiFetch("/api/tenant"+path+"/"+d.document_id+"/file",{method:"PUT",headers:{Authorization:"Bearer "+sessionStorage.getItem("token"),"Content-Type":file.type},body:file,signal:AbortSignal.timeout(30000)});if(!response.ok||(await response.json()).success!==true)throw Error("File upload could not be confirmed.");});}
 function download(d){return run(async()=>{const response=await apiFetch("/api/tenant"+path+"/"+d.document_id+"/file",{headers:{Authorization:"Bearer "+sessionStorage.getItem("token")},cache:"no-store",signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error("File is unavailable.");const blob=await response.blob();const url=URL.createObjectURL(blob);try{const link=document.createElement("a");link.href=url;link.download="document-"+d.document_id+({"application/pdf":".pdf","image/jpeg":".jpg","image/png":".png"}[blob.type]||"");link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}});}
 return <section className="fmr-document-workspace" aria-label="Private document management"><Alert variant="info">Integration environment only. Use synthetic documents. Uploaded files remain quarantined until trusted screening; no scanner is configured. Metadata review is not verification of a file or legal validity.</Alert>
 {error&&<Alert variant="error">{error}</Alert>}{notice&&<Alert variant="success">{notice}</Alert>}
 {fleet&&<Card><h3>Independent document owner</h3><div className="fmr-document-actions"><Button disabled={busy} aria-pressed={kind==="vehicle"} onClick={()=>choose("vehicle")}>Vehicle documents</Button><Button disabled={busy} aria-pressed={kind==="driver"} onClick={()=>choose("driver")}>Driver documents</Button></div><label>Select {kind}<select value={selection} disabled={busy} onChange={e=>{setSelection(e.target.value);setRecords(null);setError("");setNotice("");}}><option value="">Choose record</option>{kind==="vehicle"?vehicles.map(v=><option key={v.vehicle_id} value={v.vehicle_id}>{v.plate_number}</option>):drivers.map(d=><option key={d.membership_id} value={d.membership_id}>{d.firstname} {d.lastname} · {d.employee_id}</option>)}</select></label></Card>}
 {ownerId&&<><Button variant="secondary" disabled={busy} onClick={refresh}>Refresh document register</Button>{!records&&!error&&<p role="status">Loading documents…</p>}{records?.nextCursor&&<Alert variant="warning">First 100 document records shown.</Alert>}
 {records&&(fleet&&kind==="vehicle"||!fleet)&&<Register key={path} kind={kind} busy={busy} onSubmit={body=>run(()=>call(path,{method:"POST",body}))}/>}
 {records?.documents.map(d=><Card key={d.document_id}><h3>{d.document_type}</h3><p>Reference: {d.document_reference}</p><p>Expires: {d.expiry_date||"Not specified"} · {d.expiry_state}</p><p>Metadata: {d.status} · File: {d.scan_status||"Not uploaded"}</p>
 {!d.scan_status&&d.status==="submitted"&&d.submitted_by_membership_id===profile.membershipId&&<Upload busy={busy} onSubmit={file=>upload(d,file)}/>}
 {d.scan_status==="clean"&&<Button disabled={busy} onClick={()=>download(d)}>Download screened file</Button>}
 {fleet&&d.status==="submitted"&&d.submitted_by_membership_id!==profile.membershipId&&<form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));run(()=>call(path+"/"+d.document_id+"/review",{method:"POST",body}));}}><fieldset disabled={busy}><label>Metadata review<select name="decision"><option value="accepted">Accept metadata</option><option value="rejected">Reject metadata</option></select></label><label>Review note<input name="review_note" maxLength={2000} required/></label><Button type="submit">Record metadata review</Button></fieldset></form>}
 </Card>)}
 {records&&!records.documents.length&&<p>No documents returned for this owner.</p>}</>}
 </section>;
}

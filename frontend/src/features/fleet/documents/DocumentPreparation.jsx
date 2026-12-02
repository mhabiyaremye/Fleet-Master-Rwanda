import { useId,useRef,useState } from "react";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import {documentTypes,validateSampleDocument,expiryState} from "./document-policy.js";
import "./documents.css";

export default function DocumentPreparation({ownerType,busy=false}){
  const id=useId(), input=useRef(null);
  const types=documentTypes[ownerType];
  const [type,setType]=useState(types[0]),[expiry,setExpiry]=useState(""),[file,setFile]=useState(null),[error,setError]=useState("");
  function clear(){setFile(null);setError("");if(input.current)input.current.value="";}
  function select(event){
    const candidate=event.target.files?.[0];
    setFile(null);setError("");
    if(!candidate)return;
    if(!validateSampleDocument(candidate)){event.target.value="";setError("Choose a nonempty PDF, JPEG or PNG file with matching extension, no larger than 10 MiB.");return;}
    setFile(candidate);
  }
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Kigali",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  return <div className="fmr-document-preparation">
    <h4>Prepare document (local preview)</h4>
    <p>Use synthetic sample files only. Selection stays in memory and is discarded when leaving this section. No upload takes place.</p>
    <fieldset disabled={busy}>
      <label htmlFor={id+"-type"}>Document type</label>
      <select id={id+"-type"} value={type} onChange={e=>{setType(e.target.value);clear();setExpiry("");}}>{types.map(t=><option key={t}>{t}</option>)}</select>
      <label htmlFor={id+"-expiry"}>Expiry date (if applicable)</label>
      <input id={id+"-expiry"} type="date" value={expiry} onChange={e=>setExpiry(e.target.value)}/>
      <p role="status">Sample expiry: {expiryState(expiry,today)} (not a verified record)</p>
      <label htmlFor={id+"-file"}>Choose sample document</label>
      <input ref={input} id={id+"-file"} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={select}/>
      <Alert variant="error">{error}</Alert>
      {file&&<div className="fmr-document-local"><Icon name="details"/><div><strong>{file.name}</strong><p>{(file.size/1024).toFixed(1)} KiB · Selected locally</p></div><Button variant="secondary" onClick={clear}>Remove</Button></div>}
    </fieldset>
    <Button disabled icon="details">Upload unavailable</Button>
  </div>;
}

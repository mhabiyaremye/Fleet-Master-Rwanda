import { useId, useRef, useState } from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import Alert from "../../../shared/components/Alert.jsx";

const types = ["Vehicle registration (carte jaune)","Motor insurance","Technical inspection (Contrôle Technique)","Emissions inspection","Ownership or lease record","Other vehicle document"];
const formats = new Set(["application/pdf","image/jpeg","image/png"]);
const maxSize = 10 * 1024 * 1024;

// Local selection only; no persistent file storage, browser storage, or network transfer.
export default function VehicleDocuments({ vehicleId, plate }) {
  const id = useId();
  const fileInput = useRef(null);
  const [type,setType] = useState(types[0]);
  const [expiry,setExpiry] = useState("");
  const [file,setFile] = useState(null);
  const [error,setError] = useState("");
  function clear() {
    setFile(null);
    setError("");
    if(fileInput.current) fileInput.current.value="";
  }
  function select(event) {
    const candidate=event.target.files?.[0];
    clear();
    if(!candidate) return;
    if(!formats.has(candidate.type) || !/\.(pdf|jpe?g|png)$/i.test(candidate.name) || candidate.size===0 || candidate.size>maxSize) {
      setError("Choose a nonempty PDF, JPEG or PNG file no larger than 10 MiB.");
      return;
    }
    setFile(candidate);
  }
  return <Card className="fmr-vehicle-profile__section" data-document-owner={vehicleId}>
    <h3>Vehicle documents</h3>
    <Alert variant="info" title="Document storage not connected">This section is scoped to {plate}. Stored documents, downloads and expiry monitoring require the private document service. Do not select real confidential documents in this preview.</Alert>
    <div className="fmr-vehicle-profile__document-types">
      {types.slice(0,5).map(label=><div key={label}><Icon name="details"/><span>{label}<small>Record unavailable</small></span></div>)}
    </div>
    <div className="fmr-vehicle-profile__document-form">
      <h4>Prepare document (local preview)</h4>
      <p>Choose a sample file and optional expiry date. Selection stays in this browser session and is discarded when leaving this section. No upload takes place.</p>
      <label htmlFor={id+"-type"}>Document type</label>
      <select id={id+"-type"} value={type} onChange={event=>{setType(event.target.value);clear();setExpiry("");}}>
        {types.map(item=><option key={item}>{item}</option>)}
      </select>
      <label htmlFor={id+"-expiry"}>Expiry date (if applicable)</label>
      <input id={id+"-expiry"} type="date" value={expiry} onChange={event=>setExpiry(event.target.value)}/>
      <label htmlFor={id+"-file"}>Choose sample document</label>
      <input ref={fileInput} id={id+"-file"} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={select}/>
      <Alert variant="error">{error}</Alert>
      {file && <div className="fmr-vehicle-profile__local-file"><Icon name="details"/><div><strong>{file.name}</strong><p>{(file.size/1024).toFixed(1)} KiB · Selected locally</p></div><Button variant="secondary" onClick={clear}>Remove</Button></div>}
      <Button disabled icon="details">Upload unavailable</Button>
    </div>
  </Card>;
}

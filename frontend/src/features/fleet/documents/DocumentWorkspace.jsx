import {useEffect,useState} from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import {apiFetch} from "../../../services/api.js";
import {readDriverDirectory,driverName} from "../drivers/driver-directory.js";
import VehicleDocuments from "../vehicles/VehicleDocuments.jsx";
import DriverDocuments from "./DriverDocuments.jsx";
import "./documents.css";

export function DocumentDirectory({vehicles=[],drivers=[],driverState="loading",onRetry,busy=false}){
  const [kind,setKind]=useState("vehicle"),[selected,setSelected]=useState("");
  const vehicle=kind==="vehicle"?vehicles.find(v=>String(v.vehicle_id)===selected):null;
  const driver=kind==="driver"?drivers.find(d=>d.employee_id===selected):null;
  function change(next){setKind(next);setSelected("");}
  return <section className="fmr-document-workspace" aria-label="Document management">
    <header><h2>Document management</h2><p>Retrieve document interfaces for one vehicle or driver at a time.</p></header>
    <Alert variant="info" title="Private document service unavailable">Stored documents, verification decisions and expiry monitoring are not connected. No files have been retrieved.</Alert>
    <div className="fmr-document-metrics">{["Pending verification","Expiring documents","Expired documents","Returned for correction"].map(label=><Card key={label}><h3>{label}</h3><p>Not connected</p></Card>)}</div>
    <Card><h3>Choose record owner</h3><div className="fmr-document-actions" role="group" aria-label="Document owner type">{[["vehicle","Vehicle documents"],["driver","Driver documents"]].map(([id,label])=><Button key={id} disabled={busy} variant={kind===id?"primary":"secondary"} aria-pressed={kind===id} onClick={()=>change(id)}>{label}</Button>)}</div>
      {kind==="driver"&&driverState==="error"&&<><Alert variant="error">Driver directory unavailable.</Alert><Button variant="secondary" onClick={onRetry} disabled={busy}>Retry drivers</Button></>}
      {kind==="driver"&&driverState==="loading"&&<p role="status">Loading approved drivers…</p>}
      <label htmlFor="document-owner">Select {kind}</label><select id="document-owner" disabled={busy||(kind==="driver"&&driverState!=="ready")} value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose record</option>{kind==="vehicle"?vehicles.map(v=><option key={v.vehicle_id} value={String(v.vehicle_id)}>{v.plate_number}</option>):drivers.map(d=><option key={d.employee_id} value={d.employee_id}>{driverName(d)} ({d.employee_id})</option>)}</select>
    </Card>
    {vehicle&&<VehicleDocuments key={vehicle.vehicle_id} vehicleId={vehicle.vehicle_id} plate={vehicle.plate_number} busy={busy}/>}
    {driver&&<DriverDocuments key={driver.employee_id} employeeId={driver.employee_id}/>}
  </section>;
}
export default function DocumentWorkspace({vehicles,busy=false}){
  const [attempt,setAttempt]=useState(0),[result,setResult]=useState({state:"loading",drivers:[]});
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    async function load(){try{const token=sessionStorage.getItem("token");if(!token)throw Error("Session unavailable");const response=await apiFetch("/vehicles/approved-employees",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});const drivers=await readDriverDirectory(response);if(active)setResult({state:"ready",drivers});}catch{if(active)setResult({state:"error",drivers:[]});}}
    load();return()=>{active=false;controller.abort();};
  },[attempt]);
  function retry(){setResult({state:"loading",drivers:[]});setAttempt(v=>v+1);}
  return <DocumentDirectory vehicles={vehicles} drivers={result.drivers} driverState={result.state} onRetry={retry} busy={busy}/>;
}

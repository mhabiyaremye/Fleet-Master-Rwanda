import { useEffect, useId, useMemo, useState } from "react";
import { apiFetch } from "../../../services/api.js";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import DataTable from "../../../shared/components/DataTable.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import EmptyState from "../../../shared/components/EmptyState.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import DriverProfile from "./DriverProfile.jsx";
import { readDriverDirectory, driverName, driverVehicles, filterDrivers } from "./driver-directory.js";
import "./driver-workspace.css";

export function DriverDirectory({drivers, vehicles, onOpen, busy=false}) {
  const id=useId();
  const [query,setQuery]=useState("");
  const [custody,setCustody]=useState("all");
  const [sort,setSort]=useState("name");
  const filtered=useMemo(()=>filterDrivers(drivers,vehicles,query,custody).slice().sort((a,b)=>(sort==="id"?a.employee_id.localeCompare(b.employee_id,"en-RW"):driverName(a).localeCompare(driverName(b),"en-RW"))||a.employee_id.localeCompare(b.employee_id,"en-RW")),[drivers,vehicles,query,custody,sort]);
  return <section className="fmr-driver-directory" aria-label="Driver directory">
    <header><h2>Driver management</h2><p>Browse approved driver accounts and retrieve their independent records.</p></header>
    <Card className="fmr-driver__toolbar">
      <div><label htmlFor={id+"-search"}>Search drivers</label><input id={id+"-search"} type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or employee ID"/></div>
      <div><label htmlFor={id+"-custody"}>Vehicle custody</label><select id={id+"-custody"} value={custody} onChange={e=>setCustody(e.target.value)}><option value="all">All approved drivers</option><option value="assigned">Vehicle reference recorded</option><option value="unassigned">No vehicle reference</option></select></div>
      <div><label htmlFor={id+"-sort"}>Sort drivers</label><select id={id+"-sort"} value={sort} onChange={e=>setSort(e.target.value)}><option value="name">Driver name</option><option value="id">Employee ID</option></select></div>
      <p role="status">Showing {filtered.length} of {drivers.length} approved drivers</p>
    </Card>
    <p className="fmr-driver__note">Account approval and vehicle custody do not establish driver availability or licence eligibility.</p>
    {filtered.length ? <DataTable layout="records" key={JSON.stringify([query,custody,sort])} label="Approved driver directory" rows={filtered} rowKey={driver=>driver.employee_id} columns={[
      {id:"name",label:"Driver",render:driver=><strong>{driverName(driver)}</strong>},
      {id:"id",label:"Employee ID",render:driver=>driver.employee_id},
      {id:"status",label:"Account",render:()=> <StatusBadge variant="success">Approved account</StatusBadge>},
      {id:"custody",label:"Vehicle custody",render:driver=>{const assigned=driverVehicles(vehicles,driver.employee_id);return assigned.length?assigned.map(v=>v.plate_number||"Registration not recorded").join(", "):"No vehicle reference";}},
      {id:"eligibility",label:"Driving eligibility",render:()=>"Not established"},
      {id:"action",label:"Actions",render:driver=><Button variant="secondary" size="sm" icon="details" disabled={busy} onClick={()=>onOpen(driver.employee_id)} aria-label={"Open driver "+driver.employee_id}>View driver profile</Button>},
    ]}/> : <EmptyState title={drivers.length?"No matching drivers":"No approved drivers returned"} description={drivers.length?"Try another name, employee ID or custody filter.":"Only accounts approved with the Driver role are included."} action={drivers.length?<Button variant="secondary" onClick={()=>{setQuery("");setCustody("all");}}>Clear filters</Button>:undefined}/>}
  </section>;
}

export default function DriverWorkspace({vehicles,selectedDriverId,onSelectDriver,onOpenVehicle,busy=false}) {
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState({state:"loading",drivers:[]});
  useEffect(()=>{
    const controller=new AbortController();
    let active=true;
    async function load() {
      try {
        const token=sessionStorage.getItem("token");
        if(!token) throw new Error("Session unavailable");
        const response=await apiFetch("/vehicles/approved-employees",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
        const drivers=await readDriverDirectory(response);
        if(active) setResult({state:"ready",drivers});
      } catch {
        if(active) setResult({state:"error",drivers:[]});
      }
    }
    load();
    return ()=>{active=false;controller.abort();};
  },[attempt]);
  function retry(){setResult({state:"loading",drivers:[]});setAttempt(value=>value+1);}
  const selected=selectedDriverId!==null ? result.drivers.find(driver=>driver.employee_id===selectedDriverId):null;
  return <div className="fmr-driver-workspace">
    <div className="fmr-driver__refresh"><Button variant="secondary" icon="refresh" disabled={busy||result.state==="loading"} onClick={retry}>Refresh driver records</Button></div>
    {result.state==="loading" && <Alert variant="info" title="Loading drivers">Retrieving approved driver records…</Alert>}
    {result.state==="error" && <Card><Alert variant="error" title="Driver records unavailable">Unable to retrieve approved drivers. Retry or sign in again.</Alert><Button variant="secondary" onClick={retry} disabled={busy}>Retry drivers</Button></Card>}
    {result.state==="ready" && (selectedDriverId!==null ? selected ?
      <DriverProfile key={selected.employee_id} driver={selected} vehicles={vehicles} busy={busy} onBack={()=>onSelectDriver(null)} onOpenVehicle={onOpenVehicle}/> :
      <EmptyState title="Driver profile unavailable" description="This reference is not in the current approved-driver directory. It may no longer be approved or accessible." action={<Button variant="secondary" onClick={()=>onSelectDriver(null)}>Back to drivers</Button>}/> :
      <DriverDirectory drivers={result.drivers} vehicles={vehicles} onOpen={onSelectDriver} busy={busy}/>)}
  </div>;
}

import { useEffect, useId, useRef, useState } from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import { describeVehicleStatus } from "../vehicles/vehicle-status.js";
import { driverName, driverVehicles } from "./driver-directory.js";

const sections=[["overview","Overview","overview"],["licence","Driving licence","identity"],["documents","Documents","details"],["assignments","Assignments","vehicle"],["trips","Trips","route"],["messages","Messages","mail"],["incidents","Incidents","alert"]];
const documentTypes=["Driving licence","National identity document (if required)","Professional driving certificate","Other required driver document"];
function DriverFacts({fields}) {
  return <dl className="fmr-driver__facts">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
export default function DriverProfile({driver,vehicles,onBack,onOpenVehicle,busy=false}) {
  const [section,setSection]=useState("overview");
  const heading=useRef(null);
  const bodyId=useId();
  useEffect(()=>{heading.current?.focus();},[]);
  const name=driverName(driver);
  const custody=driverVehicles(vehicles,driver.employee_id);
  const assignment=<Card className="fmr-driver__section">
    <h3>Current vehicle custody</h3>
    {custody.length===0 ? <p>No current vehicle reference in the loaded fleet records. This does not establish driver availability.</p> :
      <div className="fmr-driver__records">{custody.map(vehicle=>{
        const status=describeVehicleStatus(vehicle.status);
        return <div key={vehicle.vehicle_id} className="fmr-driver__reference">
          <Icon name="vehicle"/><div><strong>{vehicle.plate_number || "Registration not recorded"}</strong><p>{[vehicle.make,vehicle.model].filter(Boolean).join(" ") || "Make and model not recorded"}</p><StatusBadge variant={status.variant}>{status.label}</StatusBadge></div>
          <Button variant="secondary" icon="details" disabled={busy} onClick={()=>onOpenVehicle(vehicle.vehicle_id)} aria-label={"Open vehicle "+vehicle.plate_number}>Open vehicle</Button>
        </div>;
      })}</div>}
    {custody.length>1 && <p>Multiple vehicle references returned. Review the records before allocating another vehicle.</p>}
    {section==="assignments" && <p>Assignment history is not connected. Historical records will be retrieved by this employee ID.</p>}
  </Card>;
  return <section className="fmr-driver-profile" aria-label="Driver profile" data-driver-id={driver.employee_id}>
    <div className="fmr-driver__back"><Button variant="secondary" icon="back" disabled={busy} onClick={onBack}>Back to drivers</Button><span>Drivers / {driver.employee_id}</span></div>
    <Card className="fmr-driver__identity"><span className="fmr-driver__symbol"><Icon name="user"/></span><div><h2 ref={heading} tabIndex={-1}>{name}</h2><p>{driver.employee_id} · Driver</p></div><StatusBadge variant="success">Approved account</StatusBadge></Card>
    <nav className="fmr-driver__tabs" aria-label="Driver profile sections">{sections.map(([id,label,icon])=><Button key={id} icon={icon} variant={id===section?"primary":"secondary"} aria-pressed={id===section} aria-controls={bodyId} disabled={busy} onClick={()=>setSection(id)}>{label}</Button>)}</nav>
    <div className="fmr-driver__body" id={bodyId} aria-label={sections.find(item=>item[0]===section)[1]}>
      {section==="overview" && <><Card className="fmr-driver__section"><h3>Employee information</h3><DriverFacts fields={[["Employee ID",driver.employee_id],["First name",driver.firstname || "Not recorded"],["Last name",driver.lastname || "Not recorded"],["Role","Driver"],["Account status","Approved"],["Operational availability","Not established"],["Driving eligibility","Not established"],["Contact details","Not connected"]]}/><p>Account approval is not verification of licence validity, fitness to drive or availability.</p></Card>{assignment}</>}
      {section==="licence" && <Card className="fmr-driver__section"><h3>Driving licence and eligibility</h3><DriverFacts fields={[["Licence number","Not connected"],["Licence categories","Not connected"],["Issuing authority","Not connected"],["Expiry date","Not connected"],["Verification","Not connected"],["Eligibility","Not established"]]}/><p>Licence records and verification will be retrieved for this driver only. Do not infer eligibility from account approval.</p></Card>}
      {section==="documents" && <Card className="fmr-driver__section" data-driver-document-owner={driver.employee_id}><h3>Driver documents</h3><p>Private document retrieval and review are not connected. These are document categories, not uploaded files.</p><div className="fmr-driver__document-types">{documentTypes.map(label=><div key={label}><Icon name="details"/><span>{label}<small>Record unavailable</small></span></div>)}</div><p>Document requests, authorized downloads, expiry tracking and verification will be added through the shared document workflow.</p></Card>}
      {section==="assignments" && assignment}
      {section==="trips" && <Card className="fmr-driver__section"><h3>Driver trip records</h3><p>Not connected. Assigned journeys, completed trips and dispatch instructions will be retrieved by this employee ID.</p></Card>}
      {section==="messages" && <Card className="fmr-driver__section"><h3>Communications</h3><p>Not connected. Document requests, instructions and replies will reference this driver. No messages have been sent.</p></Card>}
      {section==="incidents" && <Card className="fmr-driver__section"><h3>Incident records</h3><p>Not connected. Driver-related incident reports and follow-up records will be retrieved independently.</p></Card>}
    </div>
  </section>;
}

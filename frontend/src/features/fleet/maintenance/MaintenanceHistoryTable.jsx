import {useState} from "react";
import DataTable from "../../../shared/components/DataTable.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import Button from "../../../shared/components/Button.jsx";
import Dialog from "../../../shared/components/Dialog.jsx";
import "./maintenance-history-table.css";

const dateText=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}/.test(value)?value.slice(0,10):"Not recorded";
const formatter=new Intl.NumberFormat("en-RW",{maximumFractionDigits:2});
const km=value=>Number.isSafeInteger(value)&&value>=0?formatter.format(value)+" km":"Not recorded";
const cost=value=>(typeof value==="number"||(typeof value==="string"&&/^\d+(\.\d{1,2})?$/.test(value)))&&Number.isFinite(Number(value))&&Number(value)>=0?formatter.format(Number(value))+" RWF":"Not recorded";
function status(record){
 if(record.status==="completed")return record.ready_confirmed_at?["Completed","success"]:["Awaiting readiness","warning"];
 if(record.status==="in progress")return ["In progress","warning"];
 if(record.status==="cancelled")return ["Cancelled","neutral"];
 return ["Unknown","neutral"];
}
export default function MaintenanceHistoryTable({records,actions,onComplete,onReady,busy=false,saving}){
 const [detailId,setDetailId]=useState(null);
 const detail=records.find(r=>r.maintenance_id===detailId);
 // Keep eligible workflow records visible on page one, then most recent entries.
 const priority=r=>r.maintenance_id===actions?.completeId||r.maintenance_id===actions?.readyId?1:0;
 const sorted=[...records].sort((a,b)=>priority(b)-priority(a)||((Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0))||b.maintenance_id-a.maintenance_id);
 const columns=[
 {id:"date",label:"Service date",render:r=>dateText(r.maintenance_date)},
 {id:"type",label:"Maintenance type",render:r=><strong>{r.maintenance_type||"Not recorded"}</strong>},
 {id:"status",label:"Status",render:r=>{const [label,tone]=status(r);return <StatusBadge variant={tone}>{label}</StatusBadge>;}},
 {id:"odometer",label:"Odometer",render:r=>km(r.odometer_reading)},
 {id:"cost",label:"Recorded cost",render:r=>cost(r.cost)},
 {id:"ready",label:"Readiness confirmed",render:r=>dateText(r.ready_confirmed_at)},
 {id:"actions",label:"Actions",render:r=><div className="fmr-maintenance-table__actions">
 <Button variant="secondary" size="sm" disabled={busy} onClick={()=>setDetailId(r.maintenance_id)} aria-label={"View maintenance record "+r.maintenance_id}>Details</Button>
 {actions?.completeId===r.maintenance_id&&onComplete&&<Button icon="check" size="sm" disabled={busy} loading={saving==="complete"} loadingLabel="Completing…" onClick={()=>onComplete(r)}>Complete maintenance</Button>}
 {actions?.readyId===r.maintenance_id&&onReady&&<Button icon="shield" size="sm" variant="success" disabled={busy} loading={saving==="ready"} loadingLabel="Confirming…" onClick={()=>onReady(r)}>Confirm vehicle ready</Button>}
 </div>}
 ];
 return <>
 <DataTable layout="records" rows={sorted} columns={columns} rowKey={r=>r.maintenance_id} label="Maintenance history"/>
 {detail&&<Dialog title="Maintenance record" onClose={()=>setDetailId(null)}>
 <dl className="fmr-maintenance-table__details">{[["Maintenance type",detail.maintenance_type||"Not recorded"],["Status",status(detail)[0]],["Service date",dateText(detail.maintenance_date)],["Odometer",km(detail.odometer_reading)],["Recorded cost",cost(detail.cost)],["Completed",dateText(detail.completed_at)],["Readiness confirmed",dateText(detail.ready_confirmed_at)],["Description",detail.description||"Not recorded"]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
 <Button variant="secondary" onClick={()=>setDetailId(null)}>Close</Button>
 </Dialog>}
 </>;
}

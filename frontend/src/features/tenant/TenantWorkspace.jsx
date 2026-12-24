import {useEffect,useRef,useState} from "react";
import DashboardLayout from "../../shared/layouts/DashboardLayout.jsx";
import DashboardNavigation from "../../shared/components/DashboardNavigation.jsx";
import Card from "../../shared/components/Card.jsx";
import { AdminOverview, AdminEmployeeSearch } from "../administration/tenant/AdminWorkspaceViews.jsx";
import DataTable from "../../shared/components/DataTable.jsx";
import StatusBadge from "../../shared/components/StatusBadge.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import Feedback from "../../shared/components/Feedback.jsx";
import {apiFetch} from "../../services/api.js";
import {candidateUiRequested,candidateSession,candidateTenantRequest} from "../../services/candidate-ui-session.js";
import {CandidateWorkspaceAccount} from "../auth/CandidateAuthentication.jsx";
import CandidateInvitationForm from "../administration/tenant/CandidateInvitationForm.jsx";
import {tenantRequest,tripPayload,employeeDirectoryPath,employeeDirectoryRoles,employeePageSizes,membershipStatuses,parseEmployeeSummary} from "./tenant-client.js";
import {employeeDetailsPath,parseEmployeeDetail} from "./employee-details.ts";
import {decisionInput,decisionMarker,operationalRoles,submitMembershipDecision,submitCookieMembershipDecision} from "./membership-decision.ts";
import {lifecycleMarker,lifecycleIntent,lifecyclePath,parseLifecycleCurrent,parseLifecycleIntent,lifecycleRequest} from "./membership-lifecycle.ts";
import Dialog from "../../shared/components/Dialog.jsx";
import EmployeeHistory from "./EmployeeHistory.jsx";
import InvitationManagement from "../administration/tenant/InvitationManagement.jsx";
import InvitationAcceptance from "./InvitationAcceptance.jsx";
import {tripExpenseCategories} from "../fleet/trips/trip-expenses.js";
import {fleetNavigationGroups} from "../fleet/components/fleet-navigation.js";
import {driverSections} from "../driver/driver-workspace.js";
import {financeSections} from "../finance/finance-workspace.js";
import TenantMessages from "./TenantMessages.jsx";
import TenantDocuments from "./TenantDocuments.jsx";
import MaintenanceFuelWorkspace from "./MaintenanceFuelWorkspace.jsx";
import "../fleet/trips/trip-workspace.css";
import "../driver/driver-dashboard.css";
import "../finance/finance-dashboard.css";

const fleetItems=fleetNavigationGroups.flatMap(g=>g.items);
const adminItems=[{id:"overview",label:"Overview",icon:"overview"},{id:"employees",label:"Employees",icon:"users"},
 {id:"pending",label:"Pending applications",icon:"clock"},{id:"approved",label:"Approved memberships",icon:"approved"},
 {id:"deactivated",label:"Deactivated memberships",icon:"deactivated"},{id:"rejected",label:"Rejected applications",icon:"close"}];
const employeeSection=id=>id==="employees"||membershipStatuses.includes(id);
const initialPlan={vehicleId:"",purpose:"",origin:"",destination:"",departure:"",returnDate:"",budget:""};
const supported={admin:adminItems.map(item=>item.id),"Fleet Manager":["overview","vehicles","drivers","add-vehicle","trips","maintenance","financial-requests","fuel-planning","documents","communications"],Driver:["overview","trips","expenses","documents","messages"],"Finance Manager":["overview","trips","maintenance","fuel","messages"]};
const call=(path,options)=>candidateUiRequested?candidateTenantRequest(path,options):tenantRequest(apiFetch,sessionStorage.getItem("token"),path,options);
function Field({label,name,type="text",required=true,...props}){return <label style={{display:"grid",gap:4}}>{label}<input name={name} type={type} required={required} {...props}/></label>;}
function Action({label,onSubmit,children,busy}){
 return <form className="fmr-driver-form" onSubmit={e=>{e.preventDefault();const fields=Object.fromEntries(new FormData(e.currentTarget));onSubmit(fields);}}>
 <fieldset disabled={busy}>{children}<Button type="submit" disabled={busy}>{label}</Button></fieldset></form>;
}
function RecordList({records,render,empty="No records returned."}){return records.length?<div className="fmr-tenant-records">{records.map(render)}</div>:<p role="status">{empty}</p>;}
function RecordFacts({items}){return <dl className="fmr-record-facts">{items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??"Not recorded"}</dd></div>)}</dl>;}
function EmployeeRegister({rows,label,serverPage=false,pageSize=15,onDetails}){return rows.length?<DataTable layout="records" label={label} rows={rows} serverPage={serverPage} pageSize={pageSize} rowKey={e=>e.membership_id} columns={[
 {id:"employee",label:"Employee",render:e=><strong>{[e.firstname,e.lastname].filter(Boolean).join(" ")||e.employee_id}</strong>},
 {id:"id",label:"Employee ID",render:e=>e.employee_id},
 {id:"role",label:"Role",render:e=>e.role||"Not assigned"},
 {id:"status",label:"Status",render:e=><StatusBadge variant={e.status==="approved"?"success":e.status==="pending"?"warning":"neutral"}>{e.status}</StatusBadge>},
 ...(onDetails?[{id:"details",label:"Details",render:e=><Button variant="secondary" size="sm" aria-label={"View employee "+(e.employee_id??e.membership_id)} onClick={()=>onDetails(e.membership_id)}>View details</Button>}]:[])
 ]}/>:<p role="status">No records returned.</p>;}
function EmployeeDetails({employee,enabled,blocked,busy,onDecision}){
 const [confirmation,setConfirmation]=useState(null),[role,setRole]=useState("");
 const eligible=enabled&&employee.status==="pending"&&employee.role!=="admin";
 const canApprove=employee.account_status==="approved"&&typeof employee.employee_id==="string"&&employee.employee_id.length>0;
 const confirm=()=>onDecision(decisionInput(confirmation,confirmation==="approve"?role:undefined));
 return <Card className="fmr-tenant-record"><h3>Employee details</h3><RecordFacts items={[
 ["Employee name",[employee.firstname,employee.lastname].filter(Boolean).join(" ")||"Not recorded"],
 ["Employee ID",employee.employee_id],["Organizational role",employee.role||"Not assigned"],
 ["Membership status",employee.status],["Account status",employee.account_status]
 ]}/><p>Account and membership status are separate.</p>
 {blocked&&<Alert variant="warning">Decision outcome unconfirmed. Do not submit again. Refresh the record and contact an administrator to reconcile the audit.</Alert>}
 {eligible&&!blocked&&<div className="fmr-driver-form">
 <label>Operational role<select name="membershipDecisionRole" value={role} disabled={busy||!canApprove} onChange={e=>setRole(e.target.value)}><option value="">Select role</option>{operationalRoles.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
 {!canApprove&&<p>Approval requires an approved account and existing employee ID.</p>}
 <Button disabled={busy||!canApprove||!role} onClick={()=>setConfirmation("approve")}>Approve employee</Button>
 <Button variant="danger" disabled={busy} onClick={()=>setConfirmation("reject")}>Reject employee</Button>
 </div>}
 {confirmation&&!blocked&&<Dialog title={confirmation==="approve"?"Confirm employee approval":"Confirm employee rejection"} busy={busy} onClose={()=>setConfirmation(null)}>
 <p>{confirmation==="approve"?"Approve membership as "+role:"Reject membership"} for {employee.employee_id??employee.membership_id}? This changes only this organization.</p>
 <Button variant="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>Cancel decision</Button>
 <Button variant={confirmation==="approve"?"success":"danger"} disabled={busy} onClick={confirm}>{confirmation==="approve"?"Confirm approval":"Confirm rejection"}</Button>
 </Dialog>}</Card>;
}
function LifecycleControls({employee,lifecycle,busy,onTransition,onReconcile}){
 const [confirmation,setConfirmation]=useState(null);
 const action=employee.status==="approved"?"deactivate":"reactivate";
 const label=action==="deactivate"?"Deactivate employee":"Reactivate employee";
 const disabled=busy||lifecycle.version===null||(action==="reactivate"&&employee.account_status!=="approved");
 return <Card className="fmr-tenant-record"><h3>Membership lifecycle</h3>
 <p>Only this organization membership changes. Historical records and other organization memberships remain intact.</p>
 {lifecycle.blocked?<><Alert variant="warning">Lifecycle outcome unconfirmed. Do not submit again. Reconcile the recorded operation.</Alert>
 {lifecycle.intent?<Button variant="secondary" disabled={busy} onClick={onReconcile}>Reconcile lifecycle operation</Button>:<p>Contact an administrator to reconcile this operation before any further changes.</p>}</>:<>
 {lifecycle.version===null&&<Alert variant="warning">Lifecycle state unavailable. Refresh before proceeding.</Alert>}
 {action==="reactivate"&&employee.account_status!=="approved"&&<p>Reactivation requires an approved global account.</p>}
 <Button variant={action==="deactivate"?"danger":"success"} disabled={disabled} onClick={()=>setConfirmation(action)}>{label}</Button></>}
 {confirmation&&!lifecycle.blocked&&<Dialog title={confirmation==="deactivate"?"Confirm employee deactivation":"Confirm employee reactivation"} busy={busy} onClose={()=>setConfirmation(null)}>
 <p>{confirmation==="deactivate"?"Deactivate access for":"Reactivate access for"} {employee.employee_id??employee.membership_id} in this organization?</p>
 <p>{confirmation==="deactivate"?"Existing organization credentials will be revoked. Unresolved custody or trips prevent deactivation.":"The employee must sign in again; previously revoked credentials will not be restored."}</p>
 <Button variant="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>Cancel lifecycle change</Button>
 <Button variant={confirmation==="deactivate"?"danger":"success"} disabled={disabled} onClick={()=>onTransition(confirmation)}>{confirmation==="deactivate"?"Confirm deactivation":"Confirm reactivation"}</Button>
 </Dialog>}</Card>;
}
function TripCreate({vehicles,run,busy}){
 return <Card><h3>Prepare trip plan</h3><Action label="Save trip plan" busy={busy} onSubmit={x=>run(()=>call("/trips",{method:"POST",body:tripPayload({...initialPlan,...x},vehicles)}))}>
 <label>Assigned vehicle<select name="vehicleId" required defaultValue=""><option value="">Select vehicle</option>{vehicles.filter(v=>v.status==="in use"&&v.assignment_id&&v.assigned_membership_id).map(v=><option key={v.vehicle_id} value={v.vehicle_id}>{v.plate_number} · Driver membership {v.assigned_membership_id}</option>)}</select></label>
 <Field label="Trip purpose" name="purpose" maxLength={200}/><Field label="Departure location" name="origin" maxLength={200}/><Field label="Destination" name="destination" maxLength={200}/>
 <Field label="Departure date" name="departure" type="date"/><Field label="Expected return date" name="returnDate" type="date"/><Field label="Estimated budget (RWF)" name="budget" inputMode="decimal" pattern="(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?"/>
 </Action></Card>;
}
function TripCard({trip,role,run,busy,showExpense}){
 const path="/trips/"+trip.trip_id;
 const act=(suffix,body)=>run(()=>call(path+suffix,{method:"POST",body}));
 return <Card className="fmr-tenant-record"><h3>Trip {trip.trip_id}: {trip.purpose}</h3><p className="fmr-record-status">Trip status · {trip.status}</p><RecordFacts items={[["Route",trip.origin+" → "+trip.destination],["Departure",trip.departure_date],["Expected return",trip.return_date],["Vehicle reference",trip.vehicle_id],["Driver membership",trip.driver_membership_id],["Estimated budget",trip.estimated_budget+" RWF"]]}/>
 {role==="Fleet Manager"&&trip.status==="planned"&&<Button disabled={busy} onClick={()=>act("/submit",{})}>Submit for financial approval</Button>}
 {role==="Finance Manager"&&trip.status==="submitted"&&<Action label="Record trip decision" busy={busy} onSubmit={x=>act("/decision",{decision:x.decision,decision_note:x.note,...(x.decision==="approved"?{approved_amount:x.amount}:{})})}><label>Decision<select name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label><Field label="Approved amount (RWF; leave blank if rejecting)" name="amount" required={false} defaultValue={trip.estimated_budget}/><Field label="Decision note" name="note" maxLength={2000}/></Action>}
 {role==="Fleet Manager"&&trip.status==="authorized"&&<Action label="Authorize dispatch" busy={busy} onSubmit={x=>act("/dispatch",{safety_confirmed:x.safety==="on",starting_odometer:Number(x.odometer),readiness_note:x.note})}><Field label="Starting odometer" name="odometer" type="number" min="0" step="1"/><Field label="Readiness note" name="note" maxLength={2000}/><label><input type="checkbox" name="safety" required/> Vehicle safety confirmed</label></Action>}
 {role==="Driver"&&trip.status==="dispatched"&&<Button disabled={busy} onClick={()=>act("/departure",{})}>Confirm departure</Button>}
 {role==="Driver"&&trip.status==="in progress"&&<Action label="Report return" busy={busy} onSubmit={x=>act("/return",{final_odometer:Number(x.odometer),return_note:x.note})}><Field label="Final odometer" name="odometer" type="number" min="0" step="1"/><Field label="Return note" name="note" maxLength={2000}/></Action>}
 {role==="Fleet Manager"&&trip.status==="return reported"&&<Action label="Complete trip" busy={busy} onSubmit={x=>act("/complete",{completion_note:x.note})}><Field label="Completion note" name="note" maxLength={2000}/></Action>}
 <Button variant="secondary" disabled={busy} onClick={()=>showExpense(trip)}>View trip expenses</Button></Card>;
}
function ExpenseForm({trip,run,busy}){
 const [mode,setMode]=useState("advance");const requestId=useRef(null);
 return <Card><h3>Trip expense request</h3><Action label="Submit expense request" busy={busy} onSubmit={x=>run(async()=>{
 if(!requestId.current)requestId.current=crypto.randomUUID();
 const result=await call("/trips/"+trip.trip_id+"/expenses",{method:"POST",body:{funding_mode:mode,category:x.category,expense_date:x.date,requested_amount:x.amount,justification:x.note,evidence_reference:x.evidence||null,client_request_id:requestId.current}});
 requestId.current=null;return result;
 })}><label>Funding arrangement<select value={mode} onChange={e=>setMode(e.target.value)}><option value="advance">Advance payment</option><option value="reimbursement">Personal-money reimbursement</option></select></label><label>Expense category<select name="category">{tripExpenseCategories.map(c=><option key={c}>{c}</option>)}</select></label><Field label="Expense date" name="date" type="date" min={trip.departure_date} max={trip.return_date}/><Field label="Requested amount (RWF)" name="amount" inputMode="decimal"/><Field label="Operational justification" name="note" maxLength={2000}/><Field label="Supporting receipt reference" name="evidence" required={mode==="reimbursement"} maxLength={200}/></Action></Card>;
}
function Expenses({trip,records,balance,role,run,busy}){
 return <><Card><h3>Trip {trip.trip_id} financial register</h3>{balance&&<p>Approved: {balance.approved} RWF · Paid: {balance.paid} RWF · Outstanding advance: {balance.outstanding_advance} RWF</p>}</Card>
 {role==="Driver"&&<ExpenseForm key={trip.trip_id} trip={trip} run={run} busy={busy}/>}
 <RecordList records={records} render={e=>{
 const path="/trips/"+trip.trip_id+"/expenses/"+e.expense_id;
 const act=(suffix,body)=>run(()=>call(path+suffix,{method:"POST",body}));
 return <Card key={e.expense_id} className="fmr-tenant-record"><h3>{e.category}</h3><RecordFacts items={[["Funding arrangement",e.funding_mode],["Requested amount",e.requested_amount+" RWF"],["Status",e.status],["Justification",e.justification]]}/>{e.payment_recorded&&<p>Payment recorded.</p>}{e.evidence_reference&&<p>Evidence: {e.evidence_reference}</p>}
 {role==="Fleet Manager"&&e.status==="submitted"&&<Action busy={busy} label="Record Fleet review" onSubmit={x=>act("/review",{decision:x.decision,review_note:x.note})}><label>Decision<select name="decision"><option value="endorse">Endorse</option><option value="reject">Reject</option></select></label><Field label="Review note" name="note" maxLength={2000}/></Action>}
 {role==="Finance Manager"&&e.status==="fleet endorsed"&&<Action busy={busy} label="Record financial decision" onSubmit={x=>act("/decision",{decision:x.decision,decision_note:x.note,...(x.decision==="approve"?{approved_amount:x.amount}:{})})}><label>Decision<select name="decision"><option value="approve">Approve</option><option value="reject">Reject</option></select></label><Field label="Approved amount (RWF)" name="amount" defaultValue={e.requested_amount} required={false}/><Field label="Decision note" name="note" maxLength={2000}/></Action>}
 {role==="Finance Manager"&&e.status==="approved"&&!e.payment_recorded&&<Action busy={busy} label="Record completed external payment" onSubmit={x=>act("/payment",{payment_confirmed:x.confirmed==="on",amount:e.approved_amount,payment_reference:x.reference})}><p>Approved: {e.approved_amount} RWF. This does not initiate a transfer.</p><Field label="Payment reference" name="reference" maxLength={200}/><label><input type="checkbox" name="confirmed" required/> External payment completed and verified</label></Action>}
 </Card>;}}/></>;
}
export default function TenantWorkspace({role}){
 const baseItems=role==="Fleet Manager"?fleetItems:role==="Driver"?driverSections:role==="Finance Manager"?financeSections:adminItems;
 const items=candidateUiRequested?baseItems.filter(item=>item.id!=="documents"):baseItems;
 const [section,setSection]=useState("overview"),[data,setData]=useState(null),[attempt,setAttempt]=useState(0),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[selected,setSelected]=useState(null);
 const inFlight=useRef(false);
 const [employeeQuery,setEmployeeQuery]=useState({search:"",membershipRole:"",limit:15,cursors:["0"]});
 const [employeeDraft,setEmployeeDraft]=useState("");
 const [loadFailed,setLoadFailed]=useState(false);
 const [employeeId,setEmployeeId]=useState(null);
 function openEmployee(id){setLoadFailed(false);setData(null);setError("");setEmployeeId(id);}
 function closeEmployee(){if(inFlight.current)return;setLoadFailed(false);setData(null);setError("");setNotice("");setEmployeeId(null);}
 const employeeCursor=employeeQuery.cursors.at(-1);
 const statusFilter=membershipStatuses.includes(section)?section:undefined;
 function changeEmployeePage(next){setLoadFailed(false);setData(null);setError("");setEmployeeQuery(next);}
 function changeEmployeeRole(value){
  if(!["",...employeeDirectoryRoles].includes(value)||value===employeeQuery.membershipRole)return;
  changeEmployeePage({...employeeQuery,membershipRole:value,cursors:["0"]});
 }
 function changeEmployeeLimit(value){
  if(!employeePageSizes.includes(value)||value===employeeQuery.limit)return;
  changeEmployeePage({...employeeQuery,limit:value,cursors:["0"]});
 }
 function searchEmployees(e){
  e.preventDefault();const search=employeeDraft.trim();
  if(search===employeeQuery.search&&employeeQuery.cursors.length===1){refresh();return;}
  changeEmployeePage({...employeeQuery,search,cursors:["0"]});
 }
 useEffect(()=>{
  let active=true;const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
  const secureGeneration=candidateUiRequested?candidateSession().getSnapshot().generation:null;
  const current=()=>active&&(!candidateUiRequested||candidateSession().isCurrent(secureGeneration));
  async function load(){try{
   const me=await call("/auth/me",{signal});if(me.profile.role!==role)throw Error("Workspace role unavailable.");
   const next={profile:me.profile,vehicles:[],employees:[],trips:[],expenses:[],balance:null};
   const loadPage=async(path,key)=>{const page=await call(path+"?limit=100",{signal});if(!Array.isArray(page[key]))throw Error("Invalid record register.");next[key]=page[key];if(page.nextCursor!==null)next.truncated=true;};
   if(role==="Fleet Manager"&&["overview","vehicles","drivers","add-vehicle","trips","maintenance","financial-requests","fuel-planning","documents"].includes(section)){await loadPage("/vehicles","vehicles");await loadPage("/drivers","employees");}
   if(role==="admin"&&section==="overview"){
    const result=await call("/employees/summary",{signal});next.employeeSummary=parseEmployeeSummary(result.summary,me.profile.organizationId);
    next.invitationIssueEnabled=candidateUiRequested&&result.invitationIssueEnabled===true;
   }
   if(role==="admin"&&employeeSection(section)&&employeeId!==null){
     const detail=await call(employeeDetailsPath(employeeId),{signal});
     next.employeeDetail=parseEmployeeDetail(detail.employee,employeeId);
     next.membershipDecisionEnabled=detail.membershipDecisionEnabled===true;
     next.employeeHistoryEnabled=!candidateUiRequested&&detail.employeeHistoryEnabled===true;
     next.membershipDecisionBlocked=sessionStorage.getItem(decisionMarker(me.profile.organizationId,employeeId))!==null;
     const employee=next.employeeDetail;
     if(!candidateUiRequested&&detail.membershipLifecycleEnabled===true&&["approved","deactivated"].includes(employee.status)&&operationalRoles.includes(employee.role)&&me.profile.membershipId!==employeeId){
      const scope={organizationId:me.profile.organizationId,targetMembershipId:employeeId,actorMembershipId:me.profile.membershipId,role:employee.role};
      const lifecycle={scope,version:null,blocked:false,intent:null};
      try{
       const raw=localStorage.getItem(lifecycleMarker(scope.organizationId,employeeId));
       if(raw!==null){lifecycle.blocked=true;lifecycle.intent=parseLifecycleIntent(raw,scope);}
      }catch{lifecycle.blocked=true;}
      if(!lifecycle.blocked){
       try{lifecycle.version=parseLifecycleCurrent((await call(lifecyclePath(employeeId),{signal})).lifecycle,scope.organizationId,employeeId,employee.status);}catch{/* No mutation on unavailable or inconsistent state. */}
      }
      next.lifecycle=lifecycle;
     }
    }else if(role==="admin"&&employeeSection(section)){
     const page=await call(employeeDirectoryPath(employeeQuery.search,employeeCursor,statusFilter,employeeQuery.membershipRole,employeeQuery.limit),{signal});
     if(!Array.isArray(page.employees)||page.employees.length>employeeQuery.limit||!(page.nextCursor===null||typeof page.nextCursor==="string"&&/^[1-9]\d{0,18}$/.test(page.nextCursor)&&BigInt(page.nextCursor)>BigInt(employeeCursor)))throw Error("Invalid employee register.");
     let previous=BigInt(employeeCursor);
     next.employees=page.employees.map(row=>{
      employeeDetailsPath(row?.membership_id);
      const record=parseEmployeeDetail(row,row.membership_id),id=BigInt(record.membership_id);
      if(id<=previous||!membershipStatuses.includes(record.status)||(statusFilter!==undefined&&record.status!==statusFilter)||(employeeQuery.membershipRole&&record.role!==employeeQuery.membershipRole))throw Error("Invalid employee register.");
      previous=id;return record;
     });
     if(page.nextCursor!==null&&(next.employees.length!==employeeQuery.limit||page.nextCursor!==next.employees.at(-1).membership_id))throw Error("Invalid employee register.");
     next.employeeNext=page.nextCursor;
    }
   if(["Fleet Manager","Driver","Finance Manager"].includes(role)&&["overview","trips","expenses"].includes(section))await loadPage("/trips","trips");
   if(selected){await loadPage("/trips/"+selected.trip_id+"/expenses","expenses");next.balance=(await call("/trips/"+selected.trip_id+"/balance",{signal})).balance;}
   if(current()){setLoadFailed(false);setData(next);}
  }catch{if(current())setLoadFailed(true);}}
  load();return()=>{active=false;controller.abort();};
 },[role,section,attempt,selected,employeeQuery,employeeCursor,employeeId,statusFilter]);
 function navigate(id){
  if(inFlight.current)return;
  // Reselecting the current root section must not discard its data: the
  // retrieval effect would not rerun because its dependencies are unchanged.
  // When a record detail is open, the same section still returns to its list.
  if(id===section&&selected===null&&employeeId===null)return;
  if(role==="admin"&&id!==section){setEmployeeQuery({search:"",membershipRole:"",limit:employeeQuery.limit,cursors:["0"]});setEmployeeDraft("");}
  setSection(id);setSelected(null);setEmployeeId(null);setLoadFailed(false);setData(null);setError("");setNotice("");
 }
 function refresh(){setLoadFailed(false);setData(null);setError("");setAttempt(x=>x+1);}
 async function run(work){if(inFlight.current)return;inFlight.current=true;setBusy(true);setError("");setNotice("");try{await work();setNotice("Operation recorded.");refresh();}catch(e){setError(e.message+" Refresh records before repeating a write.");}finally{inFlight.current=false;setBusy(false);}}
 async function decideEmployee(input){
  if(inFlight.current||!data?.membershipDecisionEnabled||!data.employeeDetail||data.employeeDetail.status!=="pending")return;
  const id=data.employeeDetail.membership_id,org=data.profile.organizationId,marker=decisionMarker(org,id);
  if(sessionStorage.getItem(marker)!==null)return;
  inFlight.current=true;setBusy(true);setNotice("");setError("");
  try{
   sessionStorage.setItem(marker,"pending");
   const secure=candidateUiRequested?candidateSession():null;
   const outcome=secure?await submitCookieMembershipDecision(secure.requestBusiness,secure.isCurrent,org,id,data.profile.membershipId,input):await submitMembershipDecision(apiFetch,sessionStorage.getItem("token")||"",org,id,data.profile.membershipId,input);
   if(outcome.kind==="confirmed"){sessionStorage.removeItem(marker);setNotice("Membership decision recorded.");refresh();}
   else if(outcome.kind==="denied"){sessionStorage.removeItem(marker);setError(outcome.message);setLoadFailed(false);setData(null);setAttempt(x=>x+1);}
   else {setLoadFailed(false);setData(null);setAttempt(x=>x+1);setError(outcome.message);}
  }catch{setError("Decision could not be confirmed. Do not submit again.");setLoadFailed(false);setData(null);setAttempt(x=>x+1);}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function changeLifecycle(action,reconcile=false){
  const lifecycle=data?.lifecycle,employee=data?.employeeDetail;
  if(inFlight.current||!lifecycle||!employee)return;
  const marker=lifecycleMarker(lifecycle.scope.organizationId,employee.membership_id);
  inFlight.current=true;setBusy(true);setNotice("");setError("");
  try{
   if(!navigator.locks?.request)throw Error("Safe lifecycle submission unavailable in this browser.");
   await navigator.locks.request(marker,{ifAvailable:true},async lock=>{
   if(!lock)throw Error("Lifecycle operation already in progress. Refresh records.");
   let intent,raw=localStorage.getItem(marker);
   if(reconcile){
    if(raw===null)throw Error("Lifecycle operation unavailable. Refresh records.");
    intent=parseLifecycleIntent(raw,lifecycle.scope);
   }else{
    if(raw!==null||lifecycle.blocked||lifecycle.version===null||action!==(employee.status==="approved"?"deactivate":"reactivate"))throw Error("Lifecycle record changed. Refresh before proceeding.");
    intent=lifecycleIntent(lifecycle.scope,action,lifecycle.version,crypto.randomUUID());
    raw=JSON.stringify(intent);
    localStorage.setItem(marker,raw); // persist before dispatch; storage failure prevents writes
    if(localStorage.getItem(marker)!==raw)throw Error("Lifecycle operation could not be recorded.");
   }
   const outcome=await lifecycleRequest(apiFetch,sessionStorage.getItem("token")||"",intent,reconcile);
   if(outcome.kind==="confirmed"||outcome.kind==="denied"&&!reconcile){
    if(localStorage.getItem(marker)===raw)localStorage.removeItem(marker);
    if(outcome.kind==="confirmed")setNotice(reconcile?"Lifecycle operation reconciled.":"Membership lifecycle recorded.");
    else setError(outcome.message);
   }else setError(outcome.message);
   });
   setLoadFailed(false);setData(null);setAttempt(x=>x+1);
  }catch(e){setError(e.message||"Lifecycle outcome unconfirmed. Do not submit again.");setLoadFailed(false);setData(null);setAttempt(x=>x+1);}
  finally{inFlight.current=false;setBusy(false);}
 }
 function showExpense(trip){setSelected(trip);setLoadFailed(false);setData(null);setError("");setNotice("");}
 const heading=items.find(i=>i.id===section)?.label||"Workspace";
 return <DashboardLayout account={candidateUiRequested?<CandidateWorkspaceAccount disabled={busy}/>:undefined} title={role==="admin"?"Administrator Dashboard":role+" Dashboard"} className={role==="admin"?"fmr-tenant-admin":""} currentSection={heading} workspaceLabel={role==="admin"?"Employee administration":"Organization operations"} busy={busy} navigation={close=><DashboardNavigation items={items} active={section} disabled={busy} onChange={id=>{navigate(id);close();}}/>}>
 <section className="fmr-trip-workspace" aria-label={heading}>
 {role==="admin"?<header className="fmr-tenant-admin__heading tw:flex tw:min-w-0 tw:flex-wrap tw:items-center tw:justify-between tw:gap-4">
   <div><h2>{heading}</h2><p className="tw:text-sm tw:text-fmr-muted">{section==="overview"?"Manage employee access and membership in your organization.":"Review organization membership records."}</p></div>
   <Button variant="secondary" icon="refresh" disabled={busy} onClick={refresh}>Refresh records</Button>
 </header>:<h2>{heading}</h2>}
 <p className="tw:m-0 tw:text-sm tw:text-fmr-muted">Tenant integration environment · Connected operations only.</p>
 <Alert variant="error" title="Action required">{error}</Alert>
 <Alert variant="error" title="Records unavailable">{loadFailed?"Unable to load organization records. Refresh records to try again.":""}</Alert>
 <Feedback message={notice} clear={setNotice} title="Completed" />
 {role!=="admin"&&<Button variant="secondary" disabled={busy} onClick={refresh}>Refresh records</Button>}
 {role==="admin"&&employeeSection(section)&&employeeId!==null&&<Button variant="secondary" disabled={busy} onClick={closeEmployee}>Back to employees</Button>}
 {role==="admin"&&employeeSection(section)&&employeeId===null&&<AdminEmployeeSearch value={employeeDraft} onChange={setEmployeeDraft} onSubmit={searchEmployees} membershipRole={employeeQuery.membershipRole} onRoleChange={changeEmployeeRole} limit={employeeQuery.limit} onLimitChange={changeEmployeeLimit} onClear={()=>{setEmployeeDraft("");if(employeeQuery.search||employeeQuery.cursors.length>1)changeEmployeePage({...employeeQuery,search:"",cursors:["0"]});else refresh();}}/>}
 {!data&&!loadFailed&&<p role="status">Loading organization records…</p>}
 {data&&<><p>Organization {data.profile.organizationId} · {data.profile.employeeId}</p>{data.truncated&&<Alert variant="warning">First 100 records shown. Further pagination is not yet connected.</Alert>}
 {!supported[role]?.includes(section)?<Card><p>This workspace is not connected in tenant-only mode.</p></Card>:selected?<><Button variant="secondary" disabled={busy} onClick={()=>{setSelected(null);refresh();}}>Back to trips</Button><Expenses trip={selected} records={data.expenses} balance={data.balance} role={role} run={run} busy={busy}/></>:<>
 {["communications","messages"].includes(section)&&<TenantMessages profile={data.profile} call={call}/>}
 {!candidateUiRequested&&section==="documents"&&<TenantDocuments role={role} profile={data.profile} vehicles={data.vehicles} drivers={data.employees} call={call}/>}
 {["maintenance","financial-requests","fuel-planning","fuel"].includes(section)&&<MaintenanceFuelWorkspace key={section} section={section} role={role} vehicles={data.vehicles} call={call}/>}
 {section==="overview"&&(role==="admin"?<><AdminOverview summary={data.employeeSummary} items={adminItems} navigate={navigate} busy={busy}/>{candidateUiRequested&&data.invitationIssueEnabled&&<CandidateInvitationForm key={data.profile.organizationId} profile={data.profile}/>} {!candidateUiRequested&&<InvitationManagement key={data.profile.organizationId} organizationId={data.profile.organizationId}/>}</>:<Card><h3>Organization workspace</h3><p>Open the trip register to manage recorded journeys.</p><Button onClick={()=>navigate("trips")}>Open trips</Button></Card>)}
 {!candidateUiRequested&&section==="overview"&&<InvitationAcceptance key={data.profile.organizationId+":"+data.profile.membershipId} profile={data.profile}/>}
 {section==="drivers"&&<EmployeeRegister key={section} rows={data.employees} label={heading}/>}
 {role==="admin"&&employeeSection(section)&&employeeId!==null&&data.employeeDetail&&<><EmployeeDetails key={data.employeeDetail.membership_id} employee={data.employeeDetail} enabled={data.membershipDecisionEnabled} blocked={data.membershipDecisionBlocked} busy={busy} onDecision={decideEmployee}/>{data.lifecycle&&<LifecycleControls key={data.employeeDetail.membership_id+":"+data.employeeDetail.status} employee={data.employeeDetail} lifecycle={data.lifecycle} busy={busy} onTransition={action=>changeLifecycle(action)} onReconcile={()=>changeLifecycle(null,true)}/>}{data.employeeHistoryEnabled&&<EmployeeHistory key={data.profile.organizationId+":"+data.employeeDetail.membership_id} organizationId={data.profile.organizationId} membershipId={data.employeeDetail.membership_id}/>}</>}
 {role==="admin"&&employeeSection(section)&&employeeId===null&&<><EmployeeRegister key={section+":"+employeeCursor+":"+employeeQuery.search} rows={data.employees} label={heading} serverPage pageSize={employeeQuery.limit} onDetails={openEmployee}/><div className="fmr-data-table__pages" style={{flexWrap:"wrap"}}><Button variant="secondary" disabled={employeeQuery.cursors.length===1} onClick={()=>changeEmployeePage({...employeeQuery,cursors:employeeQuery.cursors.slice(0,-1)})}>Previous employees</Button><span role="status">Employee page {employeeQuery.cursors.length} · {data.employees.length} records</span><Button variant="secondary" disabled={!data.employeeNext} onClick={()=>changeEmployeePage({...employeeQuery,cursors:[...employeeQuery.cursors,data.employeeNext]})}>Next employees</Button></div></>}
 {section==="add-vehicle"&&<Card><h3>Register vehicle</h3><Action label="Register vehicle" busy={busy} onSubmit={x=>run(()=>call("/vehicles",{method:"POST",body:x}))}><Field label="Plate number" name="plate_number" maxLength={20}/><Field label="Make" name="make" maxLength={20}/><Field label="Model" name="model" maxLength={20}/><Field label="Year" name="year" type="number" min="1980"/><Field label="Current odometer" name="current_odometer" type="number" min="0"/></Action></Card>}
 {section==="vehicles"&&<RecordList records={data.vehicles} render={v=><Card key={v.vehicle_id} className="fmr-tenant-record"><h3>{v.plate_number}</h3><RecordFacts items={[["Make and model",[v.make,v.model].filter(Boolean).join(" ")],["Status",v.status],["Odometer",v.current_odometer==null?"Not recorded":v.current_odometer+" km"]]}/>{v.status==="available"&&<Action label="Assign vehicle" busy={busy} onSubmit={x=>run(()=>call("/vehicles/"+v.vehicle_id+"/assignment",{method:"POST",body:x}))}><label>Approved driver<select name="membershipId" required defaultValue=""><option value="">Select driver</option>{data.employees.map(e=><option key={e.membership_id} value={e.membership_id}>{e.employee_id} · {e.firstname} {e.lastname}</option>)}</select></label></Action>}{v.assignment_id&&<Button disabled={busy} onClick={()=>run(()=>call("/vehicles/"+v.vehicle_id+"/unassignment",{method:"POST",body:{assignmentId:v.assignment_id}}))}>Unassign vehicle</Button>}</Card>}/>}
 {["trips","expenses"].includes(section)&&<>{role==="Fleet Manager"&&<TripCreate vehicles={data.vehicles} run={run} busy={busy}/>}<RecordList records={data.trips} render={t=><TripCard key={t.trip_id} trip={t} role={role} run={run} busy={busy} showExpense={showExpense}/>}/></>}
 </>}</>}
 </section></DashboardLayout>;
}

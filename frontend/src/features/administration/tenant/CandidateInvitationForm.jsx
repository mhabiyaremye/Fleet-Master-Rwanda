import {useRef,useState} from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Input from "../../../shared/components/Input.jsx";
import Select from "../../../shared/components/Select.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import {candidateSession} from "../../../services/candidate-ui-session.js";
const roles=["Driver","Fleet Manager","Finance Manager"];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function exact(value,keys){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));}
function confirmed(result,profile){
 const d=result.data,r=d?.invitation;
 return result.status===201&&exact(d,["success","invitation"])&&d.success===true&&
  exact(r,["ok","organizationId","invitationId","actorMembershipId","expiresAt","deliveryStatus"])&&r.ok===true&&
  r.organizationId===profile.organizationId&&r.actorMembershipId===profile.membershipId&&typeof r.invitationId==="string"&&UUID.test(r.invitationId)&&
  typeof r.expiresAt==="string"&&Number.isFinite(Date.parse(r.expiresAt))&&r.deliveryStatus==="queued";
}
export default function CandidateInvitationForm({profile}){
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[unconfirmed,setUnconfirmed]=useState(false);
 const flight=useRef(false);
 async function submit(event){
  event.preventDefault();if(flight.current||unconfirmed)return;
  const form=event.currentTarget,body=Object.fromEntries(new FormData(form));
  const session=candidateSession(),snapshot=session.getSnapshot();
  if(!session.isCurrent(snapshot.generation)||snapshot.profile?.role!=="admin"||snapshot.profile.organizationId!==profile.organizationId||snapshot.profile.membershipId!==profile.membershipId)return;
  flight.current=true;setBusy(true);setNotice("");setError("");
  try{
   const result=await session.requestBusiness({path:"/api/tenant/invitations",method:"POST",json:body,signal:AbortSignal.timeout(20000)});
   if(!session.isCurrent(snapshot.generation)||result.generation!==snapshot.generation)return;
   if(!result.ok){
    const known={400:"Check the submitted invitation.",403:"Invitation not permitted.",409:"An invitation or membership already exists for this employee."};
    if(known[result.status]&&["INVALID_INVITATION_INPUT","ONBOARDING_ACCESS_DENIED","INVITATION_CONFLICT"].includes(result.code)){setError(known[result.status]);return;}
    throw Error("Invitation unconfirmed");
   }
   if(!confirmed(result,profile))throw Error("Invitation unconfirmed");
   form.reset();setNotice("Invitation queued for delivery. No credential is displayed.");
  }catch{if(session.isCurrent(snapshot.generation)){setUnconfirmed(true);setError("Invitation outcome unconfirmed. Do not submit again until the outbox has been reconciled.");}}
  finally{flight.current=false;setBusy(false);}
 }
 return <Card><h3>Invite employee</h3><p>Issue an invitation for an operational role. Delivery is queued, not confirmed sent.</p>
  <Alert variant="success">{notice}</Alert><Alert variant="error">{error}</Alert>
  <form className="fmr-driver-form" onSubmit={submit}><fieldset disabled={busy||unconfirmed}>
   <Input name="email" label="Employee email" type="email" autoComplete="off" maxLength={254} required/>
   <Input name="employeeId" label="Employee ID" maxLength={128} required/>
   <Select name="role" label="Requested role" required defaultValue=""><option value="">Choose role</option>{roles.map(role=><option key={role} value={role}>{role}</option>)}</Select>
   <Button type="submit" loading={busy} disabled={unconfirmed}>Queue invitation</Button>
  </fieldset></form>
 </Card>;
}

import {useEffect,useRef,useState} from "react";
import {apiFetch} from "../../services/api.js";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Input from "../../shared/components/Input.jsx";
import Alert from "../../shared/components/Alert.jsx";
import Feedback from "../../shared/components/Feedback.jsx";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const bigint=/^[1-9]\d{0,18}$/;
const validId=value=>typeof value==="string"&&bigint.test(value)&&BigInt(value)<=9223372036854775807n;
const validSecret=value=>/^[A-Za-z0-9_-]{43}$/.test(value);
const pendingText="Invitation accepted. Your membership is pending Administrator approval.";
export default function InvitationAcceptance({profile}){
 const [available,setAvailable]=useState(false),[open,setOpen]=useState(false);
 const [invitationId,setInvitationId]=useState(""),[credential,setCredential]=useState("");
 const [busy,setBusy]=useState(false),[accepted,setAccepted]=useState(null),[error,setError]=useState(""),[warning,setWarning]=useState("");
 const inFlight=useRef(false);
 const marker="fmr.invite.accept.unconfirmed:"+profile.organizationId+":"+profile.membershipId;
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  const token=sessionStorage.getItem("token");
  apiFetch("/api/tenant/invitations/acceptance",{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])})
   .then(async response=>response.ok?response.json():null)
   .then(result=>{if(active&&result?.success===true&&result.available===true)setAvailable(true);})
   .catch(()=>{});
  return ()=>{active=false;controller.abort();};
 },[]);
 async function submit(event){
  event.preventDefault();
  if(inFlight.current||accepted)return;
  const id=invitationId.trim();
  if(!uuid.test(id)||!validSecret(credential)){setError("Enter a valid invitation reference and credential.");return;}
  try{
   if(sessionStorage.getItem(marker)!==null){setWarning("A previous acceptance is unconfirmed. Contact your Administrator before trying again.");return;}
   sessionStorage.setItem(marker,id);
  }catch{setWarning("Safe invitation acceptance is unavailable.");return;}
  const token=sessionStorage.getItem("token");
  inFlight.current=true;setBusy(true);setError("");setWarning("");
  const body={invitationId:id,secret:credential};
  setCredential("");
  try{
   const response=await apiFetch("/api/tenant/invitations/acceptance",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(20000)});
   const result=await response.json();
   if(!response.ok){
    if(([400,401,403,404].includes(response.status))&&["INVALID_INVITATION_ACCEPTANCE","INVALID_TENANT_SESSION","INVITATION_ACCEPTANCE_DENIED","NOT_FOUND"].includes(result?.code)){
     sessionStorage.removeItem(marker);setError("Invitation not accepted. Check the reference, credential and account, or contact your Administrator.");return;
    }
    throw Error("Unconfirmed acceptance");
   }
   const a=result?.acceptance;
   if(response.status!==201||result.success!==true||a?.ok!==true||a.invitationId!==id||a.status!=="pending"||!validId(a.organizationId)||!validId(a.membershipId))throw Error("Unconfirmed acceptance");
   sessionStorage.removeItem(marker);setAccepted(a.organizationId);setInvitationId("");
  }catch{setWarning("Invitation acceptance is unconfirmed. Do not repeat it. Contact your Administrator to check the membership.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 if(!available)return null;
 return <Card>
  <h3>Organization invitations</h3>
  {!open?<Button variant="secondary" onClick={()=>setOpen(true)}>Accept organization invitation</Button>:<>
   <p>Test integration only. Use an invitation addressed to your existing account. Accepting it does not change your current workspace or grant access.</p>
   <Button variant="secondary" disabled={busy} onClick={()=>{setOpen(false);setCredential("");}}>Close invitation acceptance</Button>
   <Alert variant="warning" title="Acceptance needs attention">{warning}</Alert>
   <Feedback variant="error" title="Invitation not accepted" message={error} clear={setError} duration={12000}/>
   {accepted?<Alert variant="success" title="Pending approval">{pendingText} Organization {accepted}.</Alert>:<form className="tw:grid tw:gap-4 tw:max-w-xl" onSubmit={submit}>
    <Input label="Invitation reference" name="acceptInvitationId" required maxLength={36} value={invitationId} disabled={busy||Boolean(warning)} onChange={e=>setInvitationId(e.target.value)}/>
    <Input label="Invitation credential" name="acceptInvitationCredential" type="password" autoComplete="off" required maxLength={43} value={credential} disabled={busy||Boolean(warning)} onChange={e=>setCredential(e.target.value)}/>
    <Button type="submit" disabled={busy||Boolean(warning)}>{busy?"Accepting invitation…":"Submit invitation acceptance"}</Button>
   </form>}
  </>}
 </Card>;
}

import {useRef,useState} from "react";
import {Link,Navigate} from "react-router-dom";
import {apiFetch} from "../../../services/api.js";
import AuthLayout from "../../../shared/layouts/AuthLayout.jsx";
import Input from "../../../shared/components/Input.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Feedback from "../../../shared/components/Feedback.jsx";
import {useInvitedRegistrationAvailability} from "./invited-registration-availability.js";
import {useEmailVerificationAvailability} from "./email-verification-availability.js";
import "./create-account.css";
const initial={invitationId:"",secret:"",firstname:"",lastname:"",password:"",confirmation:""};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validId=v=>typeof v==="string"&&/^[1-9]\d{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const bytes=v=>new TextEncoder().encode(v).length;
const nameOK=v=>v.trim().length>0&&bytes(v.trim())<=200&&![...v].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127);
export default function InvitedRegistration(){
 const available=useInvitedRegistrationAvailability();
 const verificationAvailable=useEmailVerificationAvailability();
 const [fields,setFields]=useState(initial),[pending,setPending]=useState(false),[error,setError]=useState(""),[warning,setWarning]=useState(""),[registered,setRegistered]=useState(null);
 const inFlight=useRef(false);
 const clearSecrets=()=>setFields(p=>({...p,secret:"",password:"",confirmation:""}));
 function change(e){const {name,value}=e.target;setFields(p=>({...p,[name]:value}));}
 async function submit(e){
  e.preventDefault();if(inFlight.current||registered||warning||available!==true)return;
  const id=fields.invitationId.trim();
  if(!uuid.test(id)||!/^[A-Za-z0-9_-]{43}$/.test(fields.secret)||!nameOK(fields.firstname)||!nameOK(fields.lastname)||fields.password.length<12||bytes(fields.password)>72||fields.password.includes("\0")||fields.password!==fields.confirmation){setError("Check your invitation, names and matching passwords. Use at least 12 characters and no more than 72 UTF-8 bytes.");return;}
  const marker="fmr.registration.unconfirmed:"+id;
  try{
   if(sessionStorage.getItem(marker)!==null){setWarning("A previous registration is unconfirmed. Contact your Administrator before trying again.");clearSecrets();return;}
   sessionStorage.setItem(marker,"pending");
  }catch{setWarning("Safe registration is unavailable in this browser.");clearSecrets();return;}
  const body={invitationId:id,secret:fields.secret,firstname:fields.firstname.trim(),lastname:fields.lastname.trim(),password:fields.password};
  inFlight.current=true;setPending(true);setError("");clearSecrets();
  try{
   const response=await apiFetch("/api/tenant/onboarding/registration",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(20000)});
   const result=await response.json();
   if(!response.ok){
    if([400,403,404,429].includes(response.status)&&["INVALID_INVITATION_REGISTRATION","INVITATION_REGISTRATION_DENIED","NOT_FOUND","REGISTRATION_BUSY"].includes(result?.code)){
     sessionStorage.removeItem(marker);setError(response.status===429?"Registration is busy. Please try again later.":"Unable to register with this invitation. Check your details or contact your Administrator.");return;
    }
    throw Error("Registration unconfirmed");
   }
   const r=result?.registration;
   if(response.status!==201||result.success!==true||r?.ok!==true||r.invitationId!==id||r.status!=="pending"||!validId(r.organizationId)||!validId(r.membershipId))throw Error("Registration unconfirmed");
   sessionStorage.removeItem(marker);setRegistered(r.organizationId);setFields(initial);
  }catch{setWarning("Registration could not be confirmed. Do not repeat the request. Contact your Administrator to check your account.");}
  finally{inFlight.current=false;setPending(false);}
 }
 const props=name=>({name,value:fields[name],onChange:change,required:true,disabled:pending||Boolean(warning)});
 if(available===false)return <Navigate to="/login" replace/>;
 return <AuthLayout mode="register" title="Create your employee account" description="Register with the invitation provided by your organization." footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
  {available===null?<p role="status">Checking registration availability…</p>:registered?<Alert variant="success" title="Registration submitted">Your account and membership are pending identity verification and Administrator approval. You cannot sign in yet. Organization ID: {registered}.{verificationAvailable&&<> <Link to="/verify-account">Verify your account</Link></>}</Alert>:<>
   <Alert variant="info" title="Test integration only">Your email, organization and employee role come from the invitation. Registration does not grant access.</Alert>
   <form className="fmr-registration-form" onSubmit={submit}>
    <h2 className="fmr-registration-section-title">Invitation</h2>
    <Input {...props("invitationId")} label="Invitation reference" maxLength={36} autoComplete="off"/>
    <Input {...props("secret")} label="Invitation credential" type="password" maxLength={43} autoComplete="off"/>
    <h2 className="fmr-registration-section-title">Employee information</h2>
    <div className="fmr-registration-names">
     <Input {...props("firstname")} label="First name" autoComplete="given-name" maxLength={200}/>
     <Input {...props("lastname")} label="Last name" autoComplete="family-name" maxLength={200}/>
    </div>
    <h2 className="fmr-registration-section-title">Sign-in details</h2>
    <Input {...props("password")} label="Password" type="password" autoComplete="new-password" minLength={12} hint="At least 12 characters and no more than 72 UTF-8 bytes."/>
    <Input {...props("confirmation")} label="Confirm password" type="password" autoComplete="new-password" minLength={12}/>
    <Feedback variant="error" title="Registration unsuccessful" message={error} clear={setError} duration={12000}/>
    <Alert variant="warning" title="Registration needs attention">{warning}</Alert>
    <Button type="submit" size="lg" disabled={Boolean(warning)} loading={pending} loadingLabel="Submitting…">Register invited account</Button>
   </form>
  </>}
 </AuthLayout>;
}

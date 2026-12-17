import {useRef,useState} from "react";
import {Link,Navigate} from "react-router-dom";
import {apiFetch} from "../../../services/api.js";
import AuthLayout from "../../../shared/layouts/AuthLayout.jsx";
import Input from "../../../shared/components/Input.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Feedback from "../../../shared/components/Feedback.jsx";
import {useEmailVerificationAvailability} from "./email-verification-availability.js";
import "./create-account.css";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validId=v=>typeof v==="string"&&/^[1-9]\d{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
export default function EmailVerification(){
 const available=useEmailVerificationAvailability();
 const [reference,setReference]=useState(""),[credential,setCredential]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[warning,setWarning]=useState(""),[verified,setVerified]=useState(null);
 const inFlight=useRef(false);
 async function submit(event){
  event.preventDefault();
  if(inFlight.current||verified||warning||available!==true)return;
  const challengeId=reference.trim();
  if(!uuid.test(challengeId)||!/^[A-Za-z0-9_-]{43}$/.test(credential)){setError("Enter the verification reference and its one-time credential.");return;}
  const marker="fmr.verification.unconfirmed:"+challengeId;
  try{
   if(sessionStorage.getItem(marker)!==null){setWarning("A previous verification is unconfirmed. Contact your Administrator before repeating it.");setCredential("");return;}
   sessionStorage.setItem(marker,"pending");
  }catch{setWarning("Safe verification is unavailable in this browser.");setCredential("");return;}
  const body={challengeId,secret:credential};
  inFlight.current=true;setBusy(true);setError("");setCredential("");
  try{
   const response=await apiFetch("/api/tenant/onboarding/verification",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000),body:JSON.stringify(body)});
   const result=await response.json();
   if(!response.ok){
    if([400,403,404,429].includes(response.status)&&["INVALID_VERIFICATION","EMAIL_CHALLENGE_DENIED","NOT_FOUND","VERIFICATION_BUSY"].includes(result?.code)){
     sessionStorage.removeItem(marker);setError(response.status===429?"Verification is busy. Try again later.":"Verification was not completed. Check the credential or contact your Administrator.");return;
    }
    throw Error("Verification unconfirmed");
   }
   const v=result?.verification;
   if(response.status!==200||result.success!==true||v?.ok!==true||v.accountStatus!=="approved"||v.membershipStatus!=="pending"||!validId(v.organizationId)||!validId(v.membershipId))throw Error("Verification unconfirmed");
   sessionStorage.removeItem(marker);setVerified(v.organizationId);setReference("");
  }catch{setWarning("Verification could not be confirmed. Do not repeat the request. Contact your Administrator to check your account.");}
  finally{inFlight.current=false;setBusy(false);}
 }
 if(available===false)return <Navigate to="/login" replace/>;
 return <AuthLayout mode="register" title="Verify your employee account" description="Use the separate one-time verification credential provided to you." footer={<Link to="/login">Return to sign in</Link>}>
  {available===null?<p role="status">Checking verification availability…</p>:verified?<Alert variant="success" title="Identity verified">Your identity is verified. Your organization membership is still pending Administrator approval. Organization ID: {verified}.</Alert>:<>
   <Alert variant="info" title="Test integration only">Verification credentials expire after ten minutes. Verification does not grant workspace access.</Alert>
   <form className="fmr-registration-form" onSubmit={submit}>
    <Input label="Verification reference" name="verificationReference" maxLength={36} autoComplete="off" required value={reference} disabled={busy||Boolean(warning)} onChange={e=>setReference(e.target.value)}/>
    <Input label="One-time verification credential" name="verificationCredential" type="password" maxLength={43} autoComplete="off" required value={credential} disabled={busy||Boolean(warning)} onChange={e=>setCredential(e.target.value)}/>
    <Feedback variant="error" title="Verification unsuccessful" message={error} clear={setError} duration={12000}/>
    <Alert variant="warning" title="Verification needs attention">{warning}</Alert>
    <Button type="submit" size="lg" loading={busy} disabled={Boolean(warning)} loadingLabel="Verifying…">Verify employee account</Button>
   </form>
  </>}
 </AuthLayout>;
}

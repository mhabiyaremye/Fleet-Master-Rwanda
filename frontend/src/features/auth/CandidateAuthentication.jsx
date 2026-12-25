import {useRef,useState} from "react";
import {Link,Navigate,Outlet,useNavigate} from "react-router-dom";
import AuthLayout from "../../shared/layouts/AuthLayout.jsx";
import Input from "../../shared/components/Input.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
import {candidateSession,useCandidateSession} from "../../services/candidate-ui-session.js";
import {candidateRoleRoute,candidateRouteAccess,candidatePasswordBounds,candidatePasswordInputAllowed} from "../../services/candidate-ui-policy.js";
import {resolveLoginErrorMessage} from "./login/login-response.js";
import "./login/login.css";
import "./registration/create-account.css";

const pending=new Set(["initial","checking","suspended","signing-in","signing-out","recovering","resetting-password","registering","verifying-email"]);
const titles={rotation:"Renew secure session",login:"Sign in",registration:"Create account",verification:"Verify email",recovery:"Recover account",reset:"Reset password"};
const configs={
 rotation:{fields:[["email","Email address","email","username"],["password","Password","password","current-password"]],button:"Verify and renew session"},
 login:{fields:[["organizationId","Organization ID","text","off"],["email","Email address","email","username"],["password","Password","password","current-password"]],button:"Sign in"},
 registration:{fields:[["invitationId","Invitation reference","text","off"],["secret","Invitation credential","password","off"],["firstname","First name","text","given-name"],["lastname","Last name","text","family-name"],["password","Password","password","new-password"],["confirmation","Confirm password","password","new-password"]],button:"Create account"},
 verification:{fields:[["challengeId","Verification reference","text","off"],["secret","Verification credential","password","off"]],button:"Verify email"},
 recovery:{fields:[["email","Email address","email","email"]],button:"Request password reset"},
 reset:{fields:[["token","Recovery credential","password","off"],["newPassword","New password","password","new-password"],["confirmation","Confirm new password","password","new-password"]],button:"Reset password"}
};
function SessionStatus({view}){
 const blocked=view.status==="configuration-blocked",waiting=pending.has(view.status);
 const [checking,setChecking]=useState(false);
 async function recheck(){if(checking)return;setChecking(true);try{await candidateSession().restore({explicit:true});}finally{setChecking(false);}}
 return <AuthLayout title={blocked?"Secure access unavailable":waiting?"Checking secure session":"Confirm browser session"}>
  <p role="status">{blocked?"This authentication profile is not available in this environment.":waiting?"Please wait while your session is checked.":"The previous session could not be confirmed. Protected information remains hidden."}</p>
  {!blocked&&!waiting&&<Button loading={checking} onClick={recheck}>Check session</Button>}
 </AuthLayout>;
}
export function CandidateProtectedRoute({allowedRoles}){
 const view=useCandidateSession();
 if(candidateRouteAccess(view,allowedRoles))return <Outlet key={view.generation}/>;
 if(view.status==="authenticated")return <Navigate to={candidateRoleRoute(view.profile?.role)||"/login"} replace/>;
 if(view.status==="anonymous")return <Navigate to="/login" replace/>;
 return <SessionStatus view={view}/>;
}
export function CandidateAuthentication({kind="login"}){
 const view=useCandidateSession();
 const [method,setMethod]=useState("passkey"),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const flight=useRef(false),navigate=useNavigate();
 const rotation=kind==="rotation",canRotate=view.status==="authenticated"&&view.profile?.role!=="Driver";
 async function submit(event){
  event.preventDefault();
  if(flight.current||!(rotation?canRotate:view.status==="anonymous"))return;
  const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
  setError("");setMessage("");
  if((kind==="registration"||kind==="reset")&&values.confirmation!==(kind==="registration"?values.password:values.newPassword)){setError("Passwords do not match.");return;}
  if((kind==="registration"||kind==="reset"||kind==="login"||rotation)&&!candidatePasswordInputAllowed(kind,kind==="reset"?values.newPassword:values.password)){setError(kind==="reset"?"Use a password containing 15 to 256 characters.":kind==="registration"?"Use at least 12 characters and no more than 72 UTF-8 bytes.":"Check the password length.");return;}
  delete values.confirmation;delete values["sign-in-method"];
  if(rotation)values.organizationId=view.profile.organizationId;
  flight.current=true;setBusy(true);form.reset();
  try{
   const session=candidateSession();let result;
   if(rotation)result=await session.signInPrivileged(values);
   else if(kind==="login")result=await (method==="passkey"?session.signInPrivileged(values):session.signIn(values));
   else if(kind==="registration")result=await session.registerInvited({...values,firstname:values.firstname.trim(),lastname:values.lastname.trim()});
   else if(kind==="verification")result=await session.verifyEmail(values);
   else if(kind==="recovery")result=await session.requestRecovery(values);
   else result=await session.resetPassword(values);
   if(!result.ok){setError(kind==="login"||rotation?resolveLoginErrorMessage(result.status, result.retryAfter):result.status===429?"Too many attempts. Please wait before trying again.":"The request could not be confirmed. Check the information and try again.");}
   else if(rotation&&result.confirmed===true){const destination=candidateRoleRoute(session.getSnapshot().profile?.role);if(destination)navigate(destination,{replace:true});}
   else if(kind==="registration"&&result.pendingApproval===true)setMessage("Registration received. Verify your account and wait for membership approval.");
   else if(kind==="verification"&&result.emailVerified===true)setMessage("Email verified. Membership approval is still required before you can sign in.");
   else if(kind==="recovery")setMessage("If the account is eligible, recovery instructions will be issued.");
   else if(kind==="reset"&&result.confirmed===true)setMessage("Password reset confirmed. Sign in with the new password.");
  }catch{setError("Unable to complete the request securely. Check the information and confirm the browser session if prompted.");}
  finally{for(const key of Object.keys(values))values[key]="";flight.current=false;setBusy(false);}
 }
 if(view.status==="authenticated"&&(!rotation||!canRotate))return <Navigate to={candidateRoleRoute(view.profile?.role)||"/login"} replace/>;
 if(rotation&&view.status==="anonymous"&&!busy)return <Navigate to="/login" replace/>;
 if(!(rotation?canRotate:view.status==="anonymous")&&!busy)return <SessionStatus view={view}/>;
 const config=configs[kind];
 return <AuthLayout title={titles[kind]} mode={kind==="registration"?"register":"login"} footer={
  <nav aria-label="Account access">
   {kind!=="login"&&<p><Link to={rotation?candidateRoleRoute(view.profile?.role)||"/login":"/login"}>{rotation?"Back to workspace":"Back to sign in"}</Link></p>}
   {kind==="login"&&<><p><Link to="/recover-account">Forgot password?</Link></p><p><Link to="/create-account">Create account with invitation</Link> · <Link to="/verify-account">Verify email</Link></p></>}
   {kind==="registration"&&<p><Link to="/verify-account">Verify email</Link></p>}
   {kind==="recovery"&&<p><Link to="/reset-password">I have a recovery credential</Link></p>}
  </nav>}>
  <Alert variant="error">{error}</Alert><Alert variant="success">{message}</Alert>
  <form className="fmr-auth-form" onSubmit={submit}>
   <fieldset disabled={busy||!(rotation?canRotate:view.status==="anonymous")}>
    {kind==="login"&&<fieldset><legend>Sign-in method</legend>
      <label><input type="radio" name="sign-in-method" value="passkey" checked={method==="passkey"} onChange={()=>setMethod("passkey")}/> Administrator, fleet or finance manager (passkey)</label>
      <label><input type="radio" name="sign-in-method" value="driver" checked={method==="driver"} onChange={()=>setMethod("driver")}/> Driver (password)</label>
    </fieldset>}
    {config.fields.map(([name,label,type,autoComplete])=><Input key={name} name={name} label={label} type={type} autoComplete={autoComplete} required maxLength={name==="email"?254:200} {...(["password","newPassword","confirmation"].includes(name)?candidatePasswordBounds(kind):{})} inputMode={name==="organizationId"?"numeric":undefined} pattern={name==="organizationId"?"[1-9][0-9]{0,18}":undefined}/>)}
    <Button type="submit" loading={busy} loadingLabel="Please wait…">{config.button}</Button>
   </fieldset>
  </form>
 </AuthLayout>;
}

export function CandidateWorkspaceAccount({disabled=false}){
 const view=useCandidateSession();
 const [busy,setBusy]=useState(false),flight=useRef(false);
 async function signOut(){
  if(flight.current||view.status!=="authenticated")return;
  flight.current=true;setBusy(true);
  try{await candidateSession().signOut();}catch{/* The controller locks uncertain responses; the route hides the workspace. */}
  finally{flight.current=false;setBusy(false);}
 }
 if(view.status!=="authenticated")return null;
 return <>
  <div className="fmr-dashboard__profile" aria-label="Signed-in employee">
   <div className="fmr-dashboard__profile-text">
    <span className="fmr-dashboard__profile-name">{view.profile.firstname} {view.profile.lastname}</span>
    <span className="fmr-dashboard__profile-role">{view.profile.role}</span>
   </div>
  </div>
  {view.profile.role!=="Driver"&&!disabled&&<Link to="/secure-session">Renew secure session</Link>}
  <Button variant="secondary" icon="logout" disabled={disabled} loading={busy} onClick={signOut}>Log out</Button>
 </>;
}

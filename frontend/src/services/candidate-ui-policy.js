// Explicitly disposable frontend profile. An invalid opt-in never falls back.
export function resolveCandidateUiMode({flag,tenantMode,apiBase,origin}){
 if(flag===undefined||flag==="0"||flag==="")return "off";
 if(flag!=="1"||tenantMode!==true||apiBase!=="")return "blocked";
 try{
  const url=new URL(origin);
  if(url.origin!==origin||url.protocol!=="https:"||!["127.0.0.1","localhost","[::1]"].includes(url.hostname))return "blocked";
 }catch{return "blocked";}
 return "candidate";
}
const roleRoutes=new Map([["admin","/admin"],["Fleet Manager","/fleet-manager"],["Driver","/driver"],["Finance Manager","/finance-manager"]]);
export function candidateRoleRoute(role){return roleRoutes.get(role)??null;}
export function candidateRouteAccess(view,allowedRoles){
 return view?.status==="authenticated"&&Array.isArray(allowedRoles)&&allowedRoles.includes(view.profile?.role)&&candidateRoleRoute(view.profile.role)!==null;
}

export function candidatePasswordBounds(kind){
 if(kind==="registration")return {minLength:12,maxLength:72};
 if(kind==="reset")return {minLength:15,maxLength:512};
 return {maxLength:1024};
}
export function candidatePasswordInputAllowed(kind,password){
 if(typeof password!=="string")return false;
 const bytes=new TextEncoder().encode(password).length;
 if(kind==="registration")return password.length>=12&&bytes<=72;
 if(kind==="reset"){const length=[...password].length;return length>=15&&length<=256&&bytes<=1024;}
 return bytes>=1&&bytes<=1024;
}

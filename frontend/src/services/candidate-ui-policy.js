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

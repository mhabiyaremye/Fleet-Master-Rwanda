import {useEffect,useSyncExternalStore} from "react";
import {createCookieSessionController} from "./cookie-session.js";
import {resolveCandidateUiMode} from "./candidate-ui-policy.js";

export const candidateUiMode=resolveCandidateUiMode({
 flag:import.meta.env.VITE_FMR_C5_COOKIE_CANDIDATE,
 tenantMode:import.meta.env.VITE_TENANT_ONLY_MODE==="true",
 apiBase:import.meta.env.VITE_API_BASE_URL||"",
 origin:globalThis.location?.origin
});
export const candidateUiRequested=candidateUiMode!=="off";
const session=candidateUiMode==="candidate"?createCookieSessionController({mode:"tenant"}):null;
const blocked=Object.freeze({status:"configuration-blocked",generation:0,profile:null});
const noop=()=>()=>{};
const getBlocked=()=>blocked;

export function useCandidateSession(){
 const view=useSyncExternalStore(session?.subscribe??noop,session?.getSnapshot??getBlocked,getBlocked);
 useEffect(()=>{if(view.status==="initial")void session?.restore();},[view.status]);
 return view;
}
export function candidateSession(){
 if(!session)throw Error("Secure session unavailable.");
 return session;
}

// Ordinary JSON consumer adapter: only a confirmed cookie session and current
// generation can deliver a result. Authentication is not a generic endpoint.
export async function candidateTenantRequest(path,{method="GET",body,signal}={}){
 const controller=candidateSession(),view=controller.getSnapshot();
 if(!controller.isCurrent(view.generation))throw Error("Sign in again.");
 if(path==="/auth/me"&&method==="GET"&&body===undefined)return {success:true,profile:view.profile};
 if(typeof path!=="string"||!path.startsWith("/")||path.startsWith("//"))throw Error("Invalid endpoint.");
 const result=await controller.requestBusiness({path:"/api/tenant"+path,method,...(body===undefined?{}:{json:body}),signal:signal??AbortSignal.timeout(15000)});
 if(!controller.isCurrent(view.generation)||result.generation!==view.generation)throw Error("Session changed. Sign in again.");
 if(!result.ok)throw Error(({400:"Check the submitted information.",401:"Sign in again.",403:"This operation is not permitted.",404:"The record is unavailable.",409:"The record has changed or the operation conflicts with current data.",429:"Too many requests. Please wait."})[result.status]||"The operation could not be confirmed.");
 if(result.data?.success!==true)throw Error("Unexpected server response.");
 return result.data;
}

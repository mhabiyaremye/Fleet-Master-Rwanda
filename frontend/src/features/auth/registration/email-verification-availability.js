import {useEffect,useState} from "react";
import {apiFetch,tenantMode} from "../../../services/api.js";
export function useEmailVerificationAvailability(){
 const [available,setAvailable]=useState(tenantMode?null:false);
 useEffect(()=>{
  if(!tenantMode)return;
  const controller=new AbortController();let active=true;
  apiFetch("/api/tenant/onboarding/verification",{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])})
   .then(async response=>response.ok?await response.json():null)
   .then(result=>{if(active)setAvailable(result?.success===true&&result.available===true);})
   .catch(()=>{if(active)setAvailable(false);});
  return ()=>{active=false;controller.abort();};
 },[]);
 return available;
}

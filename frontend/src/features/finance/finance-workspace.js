import {parseRwf} from "../fleet/finance/financial-request.js";
export const financeSections=Object.freeze([
{id:"overview",label:"Overview",icon:"overview"},{id:"requests",label:"Budget requests",icon:"wallet"},{id:"fuel",label:"Fuel budgets",icon:"fuel"},{id:"maintenance",label:"Maintenance budgets",icon:"maintenance"},{id:"trips",label:"Trip budgets",icon:"route"},{id:"decisions",label:"Financial decisions",icon:"check"},{id:"reconciliation",label:"Reconciliation",icon:"details"},{id:"messages",label:"Communications",icon:"mail"},{id:"reports",label:"Financial reports",icon:"details"}
]);
export function sampleVariance(approved,actual){
 const a=parseRwf(approved),b=parseRwf(actual);
 if(a===null||b===null)return null;
 return {approved:a,actual:b,variance:b-a};
}
export function reviewSampleDecision(decision,notes,requested,approved){
 if(!["approve","reject","return"].includes(decision)||typeof notes!=="string"||!notes.trim()||notes.trim().length>2000)return null;
 const amount=parseRwf(requested);
 if(amount===null||amount<=0n)return null;
 const authorization=decision==="approve"?parseRwf(approved):null;
 if(decision==="approve"&&(authorization===null||authorization<=0n||authorization>amount))return null;
 return {decision,notes:notes.trim(),requested:amount,approved:authorization};
}

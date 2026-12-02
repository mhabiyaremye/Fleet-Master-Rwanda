export const requestCategories=Object.freeze(["Maintenance","Trips","Other"]);
export const financialStages=Object.freeze(["Draft","Submitted","Under review","Returned for correction","Rejected","Approved","Reconciled"]);
export function parseRwf(value){
  if(typeof value!=="string"||!/^\d{1,12}(\.\d{1,2})?$/.test(value))return null;
  const [whole,fraction=""]=value.split(".");
  return BigInt(whole)*100n+BigInt(fraction.padEnd(2,"0"));
}
export function validateFinancialPreview(draft,vehicles){
  if(!requestCategories.includes(draft.category))return {ok:false,message:"Choose a supported request category. Fuel drafts use Fuel Planning."};
  const title=typeof draft.title==="string"?draft.title.trim():"";
  const justification=typeof draft.justification==="string"?draft.justification.trim():"";
  const reference=typeof draft.reference==="string"?draft.reference.trim():"";
  if(!title||title.length>120||!justification||justification.length>2000||reference.length>100)return {ok:false,message:"Enter a title and justification within the indicated limits."};
  const amount=parseRwf(draft.amount);
  if(amount===null||amount<=0n)return {ok:false,message:"Enter a positive RWF amount with at most two decimal places."};
  const vehicle=vehicles.find(v=>String(v.vehicle_id)===draft.vehicleId);
  if((draft.category==="Maintenance"||draft.vehicleId!=="")&&!vehicle)return {ok:false,message:"Choose a registered vehicle."};
  return {ok:true,preview:{category:draft.category,title,justification,reference,amount,vehicleId:vehicle?.vehicle_id??null}};
}

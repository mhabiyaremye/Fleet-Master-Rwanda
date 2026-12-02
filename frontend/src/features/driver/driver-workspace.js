export const driverSections=Object.freeze([
  {id:"overview",label:"Overview",icon:"overview"},
  {id:"profile",label:"My profile",icon:"identity"},
  {id:"documents",label:"My documents",icon:"details"},
  {id:"vehicle",label:"Assigned vehicle",icon:"vehicle"},
  {id:"trips",label:"My trips",icon:"route"},
  {id:"inspection",label:"Vehicle inspection",icon:"shield"},
  {id:"expenses",label:"Fuel and expenses",icon:"fuel"},
  {id:"incidents",label:"Incident reporting",icon:"alert"},
  {id:"messages",label:"Communications",icon:"mail"},
]);
export const inspectionItems=Object.freeze(["Tyres and wheels","Brakes","Lights and indicators","Fluid levels and leaks","Safety equipment","Visible damage"]);
export function reviewInspection(values,notes){
  if(!inspectionItems.every(item=>["pass","defect","not-checked"].includes(values[item])))return null;
  const needsAttention=inspectionItems.some(item=>values[item]!=="pass");
  if(needsAttention&&!notes.trim())return null;
  return {needsAttention,notes:notes.trim(),items:inspectionItems.map(item=>({item,result:values[item]}))};
}
export function reviewDriverReport(kind,description,amount){
  if(!["expenses","incidents","messages"].includes(kind)||typeof description!=="string"||!description.trim()||description.trim().length>2000)return null;
  if(kind==="expenses"&&(!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0))return null;
  return {description:description.trim(),amount:kind==="expenses"?amount:null};
}

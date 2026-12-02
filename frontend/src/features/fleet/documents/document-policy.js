export const documentTypes=Object.freeze({
  vehicle:Object.freeze(["Vehicle registration (carte jaune)","Motor insurance","Technical inspection (Contrôle Technique)","Emissions inspection","Ownership or lease record","Other vehicle document"]),
  driver:Object.freeze(["Driving licence","National identity document (if required)","Professional driving certificate","Other required driver document"]),
});
export function validateSampleDocument(file){
  if(!file || !["application/pdf","image/jpeg","image/png"].includes(file.type) || !/\.(pdf|jpe?g|png)$/i.test(file.name) || !Number.isSafeInteger(file.size) || file.size<=0 || file.size>10*1024*1024) return false;
  const extension=file.name.split(".").pop().toLowerCase();
  return ({pdf:"application/pdf",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png"})[extension]===file.type;
}
export function expiryState(value,today){
  const valid=v=>typeof v==="string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v+"T00:00:00Z")) && new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
  if(!value)return "Not specified";
  if(!valid(value)||!valid(today))return "Invalid date";
  const days=(Date.parse(value)-Date.parse(today))/86400000;
  return days<0?"Expired":days<=30?"Expires within 30 days":"More than 30 days remaining";
}

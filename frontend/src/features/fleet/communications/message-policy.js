export const messageTopics=Object.freeze({
  driver:Object.freeze(["Document request","Licence renewal","Trip instructions","Vehicle assignment","Incident follow-up","Trip expense request","Accommodation and meals","General operations"]),
  finance:Object.freeze(["Budget follow-up","Maintenance budget","Fuel budget","Trip budget","Expense reconciliation","Trip expense approval","Accommodation and meals","General finance"]),
});
export function validateMessagePreview(draft,drivers){
  if(!Object.hasOwn(messageTopics,draft.channel)||!messageTopics[draft.channel].includes(draft.topic))return {ok:false,message:"Choose a valid communication topic."};
  if(draft.channel==="driver"&&!drivers.some(d=>d.employee_id===draft.recipient))return {ok:false,message:"Choose an approved driver account."};
  if(draft.channel==="finance"&&draft.recipient!=="")return {ok:false,message:"Finance account routing is not connected."};
  const subject=typeof draft.subject==="string"?draft.subject.trim():"";
  const body=typeof draft.body==="string"?draft.body.trim():"";
  const reference=typeof draft.reference==="string"?draft.reference.trim():"";
  if(!subject||subject.length>120||!body||body.length>2000||reference.length>100)return {ok:false,message:"Enter a subject (120 characters), message (2000 characters) and optional reference (100 characters maximum)."};
  return {ok:true,preview:{channel:draft.channel,recipient:draft.channel==="driver"?draft.recipient:null,topic:draft.topic,subject,body,reference}};
}

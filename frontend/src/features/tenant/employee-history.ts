export type HistoryKind="assignments"|"trips"|"audit";
export type HistoryRow=Readonly<Record<string,string|number|null>&{cursor:string}>;
export type HistoryPage=Readonly<{rows:HistoryRow[];nextCursor:string|null}>;
const counter=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9]\d{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const id=(v:unknown):v is string=>counter(v)&&v!=="0";
const text=(v:unknown):v is string=>typeof v==="string"&&v.length>0;
const nullable=(v:unknown)=>v===null||typeof v==="string";
const vehicle=(v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>0&&v<=2147483647;
const date=(v:unknown)=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const isRole=(v:unknown)=>v===null||v==="Driver"||v==="Fleet Manager"||v==="Finance Manager";
const obj=(v:unknown):Record<string,unknown>=>{
 if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Invalid history response.");
 return v as Record<string,unknown>;
};
function keys(o:Record<string,unknown>,names:string[]){
 if(Object.keys(o).length!==names.length||!names.every(k=>Object.hasOwn(o,k)))throw Error("Invalid history response.");
}
export function historyPath(target:string,kind:HistoryKind,after:string,limit=15){
 if(!id(target)||!["assignments","trips","audit"].includes(kind)||!(counter(after)||(kind==="audit"&&after==="-1"))||!Number.isInteger(limit)||limit<1||limit>100)throw Error("Invalid history query.");
 return "/employees/"+target+"/history/"+kind+"?"+new URLSearchParams({after,limit:String(limit)}).toString();
}
export function parseHistory(value:unknown,org:string,target:string,kind:HistoryKind,after:string,limit=15):HistoryPage{
 historyPath(target,kind,after,limit);
 if(!id(org))throw Error("Invalid organization.");
 const envelope=obj(value);keys(envelope,["success","history"]);if(envelope.success!==true)throw Error("History unavailable.");
 const p=obj(envelope.history);keys(p,["ok","organizationId","targetMembershipId","kind","rows","nextCursor"]);
 if(p.ok!==true||p.organizationId!==org||p.targetMembershipId!==target||p.kind!==kind||!Array.isArray(p.rows)||p.rows.length>limit||!(p.nextCursor===null||counter(p.nextCursor)))throw Error("Invalid history response.");
 let previous=after;
 const rows=p.rows.map((v:unknown):HistoryRow=>{
  const r=obj(v);
  if(!counter(r.cursor)||BigInt(r.cursor)<=BigInt(previous))throw Error("Invalid history order.");
  previous=r.cursor;
  if(kind==="assignments"){
   keys(r,["cursor","vehicleId","assignedAt","unassignedAt","reason"]);
   if(!id(r.cursor)||!vehicle(r.vehicleId)||!text(r.assignedAt)||!(r.unassignedAt===null||text(r.unassignedAt))||!nullable(r.reason))throw Error("Invalid assignment history.");
  }else if(kind==="trips"){
   keys(r,["cursor","vehicleId","assignmentId","purpose","origin","destination","departureDate","returnDate","status"]);
   if(!id(r.cursor)||!id(r.assignmentId)||!vehicle(r.vehicleId)||!text(r.purpose)||!text(r.origin)||!text(r.destination)||!date(r.departureDate)||!date(r.returnDate)||!["completed","cancelled","rejected"].includes(String(r.status))||typeof r.status!=="string")throw Error("Invalid trip history.");
  }else{
   keys(r,["cursor","source","actorMembershipId","action","previousStatus","nextStatus","previousRole","nextRole","revokedSessions","occurredAt"]);
   if(!id(r.actorMembershipId)||r.actorMembershipId===target||!isRole(r.previousRole)||!isRole(r.nextRole)||typeof r.occurredAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(r.occurredAt))throw Error("Invalid audit event.");
   const decision=r.source==="decision"&&r.cursor==="0"&&r.previousStatus==="pending"&&r.revokedSessions===null&&((r.action==="approve"&&r.nextStatus==="approved"&&r.nextRole!==null)||(r.action==="reject"&&r.nextStatus==="rejected"&&r.previousRole===r.nextRole));
   const lifecycle=r.source==="lifecycle"&&id(r.cursor)&&r.previousRole!==null&&r.previousRole===r.nextRole&&counter(r.revokedSessions)&&((r.action==="deactivate"&&r.previousStatus==="approved"&&r.nextStatus==="deactivated")||(r.action==="reactivate"&&r.previousStatus==="deactivated"&&r.nextStatus==="approved"&&r.revokedSessions==="0"));
   if(!decision&&!lifecycle)throw Error("Invalid audit transition.");
  }
  return r as HistoryRow;
 });
 if(p.nextCursor!==null&&(rows.length!==limit||p.nextCursor!==rows.at(-1)?.cursor))throw Error("Invalid history cursor.");
 return {rows,nextCursor:p.nextCursor};
}

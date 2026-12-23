"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
class FuelBudgetError extends Error{
 constructor(code){super(code==="NOT_FOUND"?"Fuel budget resource not found":"Invalid fuel budget");this.code=code;}
}
function invalid(){throw new FuelBudgetError("INVALID_INPUT");}
function integer(value,min,max){
 if(!["string","number"].includes(typeof value)||!/^(0|[1-9]\d*)$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)invalid();
 return Number(value);
}
function decimal(value){
 if(typeof value!=="string"||!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value))invalid();
 const [whole,fraction=""]=value.split(".");
 return BigInt(whole)*100n+BigInt(fraction.padEnd(2,"0"));
}
function format(cents){return String(cents/100n)+"."+String(cents%100n).padStart(2,"0");}
function validateFuelDraft(input){
 const month=input?.budget_month,reason=input?.justification;
 if(typeof month!=="string"||!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)||typeof reason!=="string"||!reason.trim()||Array.from(reason.trim()).length>2000||reason.includes("\x00")||!Array.isArray(input.items)||input.items.length<1||input.items.length>500)invalid();
 const seen=new Set();let total=0n;
 const items=input.items.map(item=>{
  if(!item||typeof item!=="object"||Array.isArray(item))invalid();
  const vehicle=integer(item.vehicle_id,1,2147483647),energy=item.energy_type;
  if(seen.has(vehicle)||!["petrol","diesel","electric","hybrid"].includes(energy)||typeof item.is_included!=="boolean")invalid();
  seen.add(vehicle);
  const litres=decimal(item.requested_litres??"0"),fuelPrice=decimal(item.price_per_litre??"0"),kwh=decimal(item.requested_kwh??"0"),electricPrice=decimal(item.price_per_kwh??"0");
  if((energy==="electric"&&(litres||fuelPrice))||(["petrol","diesel"].includes(energy)&&(kwh||electricPrice)))invalid();
  // Match PostgreSQL NUMERIC rounding: round combined line total half up.
  const cents=item.is_included?(litres*fuelPrice+kwh*electricPrice+50n)/100n:0n;
  if(cents>99999999999999n)invalid();
  total+=cents;
  return {vehicle_id:vehicle,energy_type:energy,requested_litres:format(litres),price_per_litre:format(fuelPrice),requested_kwh:format(kwh),price_per_kwh:format(electricPrice),is_included:item.is_included,estimated_cost:format(cents)};
 });
 if(total>99999999999999n)invalid();
 return {budget_month:month+"-01",justification:reason.trim(),items,total:format(total)};
}
function transaction(pool,access,roles,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);
}
const projection="p.proposal_id,p.budget_month,p.justification,p.status,p.creator_membership_id::text AS creator_membership_id,p.created_at,p.updated_at";
async function createTenantFuelDraft(pool,access,input){
 const draft=validateFuelDraft(input);
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId;
  const vehicles=await client.query("SELECT vehicle_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=ANY($2::int[]) ORDER BY vehicle_id FOR SHARE",[org,draft.items.map(i=>i.vehicle_id)]);
  if(vehicles.rowCount!==draft.items.length)throw new FuelBudgetError("NOT_FOUND");
  const {rows:[proposal]}=await client.query("INSERT INTO public.fuel_budget_proposals(organization_id,creator_membership_id,created_by,budget_month,justification) VALUES ($1,$2,$3,$4,$5) RETURNING proposal_id,status",[org,ctx.membershipId,ctx.userId,draft.budget_month,draft.justification]);
  const inserted=await client.query(
   "INSERT INTO public.fuel_budget_items(organization_id,proposal_id,vehicle_id,energy_type,requested_litres,price_per_litre,requested_kwh,price_per_kwh,is_included,estimated_cost) SELECT $1,$2,i.vehicle_id,i.energy_type,i.requested_litres,i.price_per_litre,i.requested_kwh,i.price_per_kwh,i.is_included,i.estimated_cost FROM jsonb_to_recordset($3::jsonb) AS i(vehicle_id int,energy_type text,requested_litres numeric,price_per_litre numeric,requested_kwh numeric,price_per_kwh numeric,is_included boolean,estimated_cost numeric)",
   [org,proposal.proposal_id,JSON.stringify(draft.items)]);
  if(inserted.rowCount!==draft.items.length)throw Error("Unexpected fuel item count");
  return {...proposal,total:draft.total,item_count:inserted.rowCount};
 });
}
async function listTenantFuelBudgets(pool,access,{after=0,limit=50}={}){
 const cursor=integer(after,0,2147483647),size=integer(limit,1,100);
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager","Finance Manager"],effect:"read",businessError:FuelBudgetError},async(client,ctx)=>{
  const {rows}=await client.query("SELECT "+projection+",(SELECT COALESCE(SUM(i.estimated_cost),0)::numeric(14,2) FROM public.fuel_budget_items i WHERE i.organization_id=p.organization_id AND i.proposal_id=p.proposal_id) AS total FROM public.fuel_budget_proposals p WHERE p.organization_id=$1 AND p.proposal_id>$2 AND ($3::boolean OR p.status<>'draft') ORDER BY p.proposal_id LIMIT $4",[ctx.organizationId,cursor,ctx.role==="Fleet Manager",size+1]);
  const proposals=rows.slice(0,size);
  return {proposals,nextCursor:rows.length>size?proposals.at(-1).proposal_id:null};
 });
}
async function getTenantFuelBudget(pool,access,proposalId){
 const id=integer(proposalId,1,2147483647);
 return withBusinessTenantTransaction(pool,access,{allowedRoles:["Fleet Manager","Finance Manager"],effect:"read",businessError:FuelBudgetError},async(client,ctx)=>{
  const {rows:[proposal]}=await client.query("SELECT "+projection+" FROM public.fuel_budget_proposals p WHERE p.organization_id=$1 AND p.proposal_id=$2 AND ($3::boolean OR p.status<>'draft')",[ctx.organizationId,id,ctx.role==="Fleet Manager"]);
  if(!proposal)return null;
  const {rows:items}=await client.query("SELECT i.vehicle_id,i.energy_type,i.requested_litres,i.price_per_litre,i.requested_kwh,i.price_per_kwh,i.is_included,i.estimated_cost FROM public.fuel_budget_items i JOIN public.vehicles v ON v.organization_id=i.organization_id AND v.vehicle_id=i.vehicle_id WHERE i.organization_id=$1 AND i.proposal_id=$2 ORDER BY i.vehicle_id LIMIT 501",[ctx.organizationId,id]);
  if(items.length>500)throw new FuelBudgetError("INVALID_INPUT");
  return {...proposal,items};
 });
}
function conflict(){throw new FuelBudgetError("FUEL_BUDGET_CONFLICT");}
async function lockProposal(client,org,id){
 const {rows:[p]}=await client.query("SELECT proposal_id,to_char(budget_month,'YYYY-MM') AS budget_month,justification,status,creator_membership_id::text AS creator_membership_id FROM public.fuel_budget_proposals WHERE organization_id=$1 AND proposal_id=$2 FOR UPDATE",[org,id]);
 if(!p)throw new FuelBudgetError("NOT_FOUND");
 return p;
}
async function verifiedSnapshot(client,org,p){
 // Include all proposal items to detect incomplete transitional ownership.
 const {rows}=await client.query("SELECT organization_id::text AS organization_id,vehicle_id,energy_type,requested_litres,price_per_litre,requested_kwh,price_per_kwh,is_included,estimated_cost FROM public.fuel_budget_items WHERE proposal_id=$1 ORDER BY vehicle_id LIMIT 501 FOR SHARE",[p.proposal_id]);
 if(rows.some(i=>i.organization_id!==org))conflict();
 const draft=validateFuelDraft({budget_month:p.budget_month,justification:p.justification,items:rows});
 if(draft.total==="0.00"||rows.some((i,index)=>i.estimated_cost!==draft.items[index].estimated_cost))conflict();
 const vehicles=await client.query("SELECT vehicle_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=ANY($2::int[]) ORDER BY vehicle_id FOR SHARE",[org,draft.items.map(i=>i.vehicle_id)]);
 if(vehicles.rowCount!==draft.items.length)conflict();
 return draft;
}
async function submitTenantFuelBudget(pool,access,proposalId){
 const id=integer(proposalId,1,2147483647);
 return transaction(pool,access,["Fleet Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,p=await lockProposal(client,org,id);
  if(p.status!=="draft"||p.creator_membership_id!==ctx.membershipId)conflict();
  const snapshot=await verifiedSnapshot(client,org,p);
  const result=await client.query("INSERT INTO public.fuel_budget_submissions(organization_id,proposal_id,submitted_by_membership_id,submitted_total,snapshot) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING submitted_at,submitted_total",[org,id,ctx.membershipId,snapshot.total,JSON.stringify(snapshot)]);
  const updated=await client.query("UPDATE public.fuel_budget_proposals SET status='submitted',updated_at=clock_timestamp() WHERE organization_id=$1 AND proposal_id=$2 AND status='draft'",[org,id]);
  if(updated.rowCount!==1)conflict();
  return {proposal_id:id,status:"submitted",...result.rows[0]};
 });
}
async function decideTenantFuelBudget(pool,access,proposalId,input){
 const id=integer(proposalId,1,2147483647),decision=input?.decision,note=input?.decision_note;
 if(!["approved","rejected"].includes(decision)||typeof note!=="string"||!note.trim()||Array.from(note.trim()).length>2000||note.includes("\x00"))invalid();
 return transaction(pool,access,["Finance Manager"],async(client,ctx)=>{
  const org=ctx.organizationId,p=await lockProposal(client,org,id);
  if(p.status!=="submitted"||p.creator_membership_id===ctx.membershipId)conflict();
  const {rows:[submission]}=await client.query("SELECT submitted_by_membership_id::text AS submitter,submitted_total,snapshot FROM public.fuel_budget_submissions WHERE organization_id=$1 AND proposal_id=$2 FOR SHARE",[org,id]);
  if(!submission||submission.submitter===ctx.membershipId)conflict();
  const current=await verifiedSnapshot(client,org,p);
  const same=await client.query("SELECT $1::jsonb=$2::jsonb AS matches",[JSON.stringify(current),JSON.stringify(submission.snapshot)]);
  if(!same.rows[0].matches||current.total!==submission.submitted_total)conflict();
  const result=await client.query("INSERT INTO public.fuel_budget_decisions(organization_id,proposal_id,decided_by_membership_id,decision,decision_note) VALUES ($1,$2,$3,$4,$5) RETURNING decided_at,decision,decision_note",[org,id,ctx.membershipId,decision,note.trim()]);
  const updated=await client.query("UPDATE public.fuel_budget_proposals SET status=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND proposal_id=$2 AND status='submitted'",[org,id,decision]);
  if(updated.rowCount!==1)conflict();
  return {proposal_id:id,status:decision,submitted_total:submission.submitted_total,...result.rows[0]};
 });
}
module.exports={validateFuelDraft,createTenantFuelDraft,listTenantFuelBudgets,getTenantFuelBudget,submitTenantFuelBudget,decideTenantFuelBudget,FuelBudgetError};


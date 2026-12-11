"use strict";
const {withTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
class EmployeeInputError extends Error {
 constructor(){super("Invalid employee query");this.code="INVALID_EMPLOYEE_INPUT";}
}
const allRoles=["admin","Fleet Manager","Finance Manager","Driver"];
function pageOptions({after="0",limit=50}={}){
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)throw new EmployeeInputError();
 return {after,limit};
}
function transaction(pool,access,allowedRoles,work){
 return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles},work);
}
// Explicit projections: no password hashes, global roles, global employee IDs,
// emails or identity documents in these membership directories.
const fields="m.membership_id::text AS membership_id,m.employee_id,m.role,m.status,u.firstname,u.lastname";
const join=" FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id ";
async function listTenantEmployees(pool,access,options){
 const {after,limit}=pageOptions(options);
 const raw=options?.search??"";
 if(typeof raw!=="string"||raw.length>80||/[\u0000-\u001f\u007f]/.test(raw))throw new EmployeeInputError();
 const search=raw.trim();
 return transaction(pool,access,["admin"],async(client,context)=>{
  const {rows}=await client.query("SELECT "+fields+",u.status AS account_status"+join+
   "WHERE m.organization_id=$1 AND m.membership_id>$2 AND ($4='' OR strpos(lower(m.employee_id),lower($4))>0 OR strpos(lower(concat_ws(' ',u.firstname,u.lastname)),lower($4))>0) ORDER BY m.membership_id LIMIT $3",[context.organizationId,after,limit+1,search]);
  const employees=rows.slice(0,limit);return {employees,nextCursor:rows.length>limit?employees.at(-1).membership_id:null};
 });
}
async function listTenantDrivers(pool,access,options){
 const {after,limit}=pageOptions(options);
 return transaction(pool,access,["Fleet Manager"],async(client,context)=>{
  const {rows}=await client.query("SELECT "+fields+join+
   "WHERE m.organization_id=$1 AND m.membership_id>$2 AND m.role='Driver' AND m.status='approved' AND u.status='approved' ORDER BY m.membership_id LIMIT $3",[context.organizationId,after,limit+1]);
  const employees=rows.slice(0,limit);return {employees,nextCursor:rows.length>limit?employees.at(-1).membership_id:null};
 });
}
async function getEmployeeForRoles(pool,access,membershipId,allowedRoles){
 if(!validOrganizationId(membershipId))throw new EmployeeInputError();
 return transaction(pool,access,allowedRoles,async(client,context)=>{
  const admin=context.role==="admin";
  const {rows}=await client.query("SELECT "+fields+(admin?",u.status AS account_status":"")+join+
   "WHERE m.organization_id=$1 AND m.membership_id=$2"+(admin?"":" AND m.role='Driver' AND m.status='approved' AND u.status='approved'"),[context.organizationId,membershipId]);
  return rows[0]??null;
 });
}
function getTenantEmployee(pool,access,membershipId){
 return getEmployeeForRoles(pool,access,membershipId,["admin","Fleet Manager"]);
}
async function getAdminTenantEmployee(pool,access,membershipId){
 const id=positiveBigintIdSchema.safeParse(membershipId);
 if(!id.success)throw new EmployeeInputError();
 return getEmployeeForRoles(pool,access,id.data,["admin"]);
}
async function getOwnTenantMembership(pool,access){
 return transaction(pool,access,allRoles,async(client,context)=>{
  const {rows}=await client.query("SELECT "+fields+join+
   "WHERE m.organization_id=$1 AND m.membership_id=$2 AND m.user_id=$3",[context.organizationId,context.membershipId,context.userId]);
  return rows[0]??null;
 });
}
module.exports={listTenantEmployees,listTenantDrivers,getTenantEmployee,getAdminTenantEmployee,getOwnTenantMembership,EmployeeInputError};

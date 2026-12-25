"use strict";
const {withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const roles=["Fleet Manager","Driver","Finance Manager"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class MessageError extends Error{constructor(code){super("Communication operation unavailable");this.code=code;}}
function invalid(){throw new MessageError("INVALID_INPUT");}
function clean(value,max){if(typeof value!=="string"||!value.trim()||Array.from(value.trim()).length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))invalid();return value.trim();}
function page({after="0",limit=50}={}){if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();return {after,limit};}
function transaction(pool,access,effect,work){return withBusinessTenantTransaction(pool,access,{allowedRoles:roles,effect,businessError:MessageError},work);}
function recipients(role){return role==="Fleet Manager"?["Driver","Finance Manager"]:["Fleet Manager"];}
const fields="message_id::text AS message_id,sender_membership_id::text AS sender_membership_id,recipient_membership_id::text AS recipient_membership_id,subject,body,sent_at,read_at";
async function listMessageRecipients(pool,access,options){
 const {after,limit}=page(options);
 return transaction(pool,access,"read",async(client,ctx)=>{
  const {rows}=await client.query("SELECT m.membership_id::text AS membership_id,m.employee_id,m.role,u.firstname,u.lastname FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.role=ANY($2::text[]) AND m.status='approved' AND u.status='approved' AND m.membership_id>$3 ORDER BY m.membership_id LIMIT $4",[ctx.organizationId,recipients(ctx.role),after,limit+1]);
  const contacts=rows.slice(0,limit);return {contacts,nextCursor:rows.length>limit?contacts.at(-1).membership_id:null};
 });
}
async function sendMessage(pool,access,input){
 const recipient=input?.recipient_membership_id,request=input?.client_request_id;
 if(!validOrganizationId(recipient)||typeof request!=="string"||!uuid.test(request))invalid();
 const subject=clean(input.subject,160),body=clean(input.body,4000);
 return transaction(pool,access,"write",async(client,ctx)=>{
  const target=await client.query("SELECT 1 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.membership_id=$2 AND m.role=ANY($3::text[]) AND m.status='approved' AND u.status='approved' FOR SHARE OF m,u",[ctx.organizationId,recipient,recipients(ctx.role)]);
  if(target.rowCount!==1||recipient===ctx.membershipId)throw new MessageError("NOT_FOUND");
  const result=await client.query("INSERT INTO public.tenant_messages(organization_id,sender_membership_id,recipient_membership_id,client_request_id,subject,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(organization_id,sender_membership_id,client_request_id) DO NOTHING RETURNING "+fields,[ctx.organizationId,ctx.membershipId,recipient,request,subject,body]);
  if(result.rowCount===1)return result.rows[0];
  const {rows:[existing]}=await client.query("SELECT "+fields+" FROM public.tenant_messages WHERE organization_id=$1 AND sender_membership_id=$2 AND client_request_id=$3",[ctx.organizationId,ctx.membershipId,request]);
  if(!existing||existing.recipient_membership_id!==recipient||existing.subject!==subject||existing.body!==body)throw new MessageError("MESSAGE_CONFLICT");
  return existing;
 });
}
async function listMessages(pool,access,options){
 const {after,limit}=page(options);
 const box=options?.box??"inbox";
 if(!["inbox","sent"].includes(box))invalid();
 return transaction(pool,access,"read",async(client,ctx)=>{
  const column=box==="inbox"?"recipient_membership_id":"sender_membership_id";
  const {rows}=await client.query("SELECT "+fields+" FROM public.tenant_messages WHERE organization_id=$1 AND "+column+"=$2 AND ($3::bigint=0 OR message_id<$3) ORDER BY message_id DESC LIMIT $4",[ctx.organizationId,ctx.membershipId,after,limit+1]);
  const messages=rows.slice(0,limit);return {messages,nextCursor:rows.length>limit?messages.at(-1).message_id:null};
 });
}
async function acknowledgeMessage(pool,access,messageId){
 if(!validOrganizationId(messageId))invalid();
 return transaction(pool,access,"write",async(client,ctx)=>{
  const {rows:[message]}=await client.query("UPDATE public.tenant_messages SET read_at=COALESCE(read_at,clock_timestamp()) WHERE organization_id=$1 AND recipient_membership_id=$2 AND message_id=$3 RETURNING "+fields,[ctx.organizationId,ctx.membershipId,messageId]);
  if(!message)throw new MessageError("NOT_FOUND");
  return message;
 });
}
module.exports={listMessageRecipients,sendMessage,listMessages,acknowledgeMessage};

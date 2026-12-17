"use strict";
const {z}=require("zod");
const {positiveBigintIdSchema,operationalRoleSchema,userRoleSchema,accountStatusSchema,organizationStatusSchema}=require("./account-contracts.cjs");

// Inert onboarding policy. The actor snapshot must eventually come from
// verified, transaction-local server authority, never from the HTTP body.
const actorSchema=z.strictObject({
 organizationId:positiveBigintIdSchema,membershipId:positiveBigintIdSchema,
 userId:z.number().int().min(1).max(2147483647),role:userRoleSchema,
 membershipStatus:accountStatusSchema,accountStatus:accountStatusSchema,
 organizationStatus:organizationStatusSchema,
});
const emailSchema=z.string().refine(value=>Buffer.byteLength(value,"utf8")<=254&&
 value.trim()===value&&!/[\x00-\x20\x7f]/.test(value)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
 .transform(value=>value.toLowerCase()).refine(value=>Buffer.byteLength(value,"utf8")<=254);
const employeeIdSchema=z.string().min(1).max(128).refine(value=>
 value.trim()===value&&!/[\x00-\x1f\x7f]/.test(value)&&Buffer.byteLength(value,"utf8")<=128);
const invitationInputSchema=z.strictObject({email:emailSchema,employeeId:employeeIdSchema,role:operationalRoleSchema});
const reject=code=>Object.freeze({ok:false,code});
function proposeEmployeeInvitation(actorSnapshot,body){
 const actor=actorSchema.safeParse(actorSnapshot);
 if(!actor.success||actor.data.role!=="admin"||actor.data.membershipStatus!=="approved"||
 actor.data.accountStatus!=="approved"||actor.data.organizationStatus!=="active")return reject("ONBOARDING_ACCESS_DENIED");
 const input=invitationInputSchema.safeParse(body);
 if(!input.success)return reject("INVALID_INVITATION_INPUT");
 // This is a proposal only: it creates neither an account nor a membership,
 // issues no credential, and must not be returned as a confirmed write.
 return Object.freeze({ok:true,proposal:Object.freeze({
  organizationId:actor.data.organizationId,actorMembershipId:actor.data.membershipId,
  email:input.data.email,employeeId:input.data.employeeId,requestedRole:input.data.role,
  membershipStatus:"pending",
 })});
}
module.exports={invitationInputSchema,proposeEmployeeInvitation};

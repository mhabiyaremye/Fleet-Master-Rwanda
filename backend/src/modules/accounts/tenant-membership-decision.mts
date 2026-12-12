/**
 * PRODUCT-03A: inert membership decision policy. No pool, query, HTTP, session
 * verifier, grants or side effects. Actor/target snapshots must eventually be
 * read from trusted server authority inside one locked transaction.
 * A returned proposal is not a grant, a committed result or durable audit.
 */
import { z } from "zod";
import {
  positiveBigintIdSchema, operationalRoleSchema, userRoleSchema,
  accountStatusSchema, organizationStatusSchema,
} from "./account-contracts.cjs";
import type { MembershipDecisionInput, MembershipStatus, OrganizationId, MembershipId, OperationalRole } from "../../../../shared/contracts/identity.js";

export const membershipStatusSchema = z.enum(["pending", "approved", "rejected", "deactivated"]);
export const membershipDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("approve"), role: operationalRoleSchema }),
  z.strictObject({ action: z.literal("reject") }),
]);
const userIdSchema = z.number().int().min(1).max(2147483647);
const actorSchema = z.strictObject({
  organizationId: positiveBigintIdSchema, membershipId: positiveBigintIdSchema,
  userId: userIdSchema, role: userRoleSchema, membershipStatus: membershipStatusSchema,
  accountStatus: accountStatusSchema, organizationStatus: organizationStatusSchema,
});
const targetSchema = z.strictObject({
  organizationId: positiveBigintIdSchema, membershipId: positiveBigintIdSchema,
  userId: userIdSchema, role: userRoleSchema.nullable(), membershipStatus: membershipStatusSchema,
  accountStatus: accountStatusSchema, employeeId: z.string().nullable(),
});
export type MembershipDecisionProposal = Readonly<{
  organizationId: OrganizationId;
  actorMembershipId: MembershipId;
  targetMembershipId: MembershipId;
  action: MembershipDecisionInput["action"];
  expectedStatus: Extract<MembershipStatus, "pending">;
  nextStatus: Extract<MembershipStatus, "approved" | "rejected">;
  previousRole: OperationalRole | null;
  nextRole: OperationalRole | null;
}>;
export type DecisionResult =
  | Readonly<{ ok: true; proposal: MembershipDecisionProposal }>
  | Readonly<{ ok: false; code: "INVALID_MEMBERSHIP_DECISION" | "MEMBERSHIP_ACCESS_DENIED" | "MEMBERSHIP_NOT_FOUND" | "MEMBERSHIP_STATE_CONFLICT" }>;
const deny = (code: Extract<DecisionResult, {ok:false}>["code"]): DecisionResult => Object.freeze({ok:false,code});
function existingEmployeeId(value: string | null): boolean {
  // Deliberately conservative subset of the DB's btrim/character-length rule.
  // No normalization or employee-ID assignment in this operation.
  return value!==null && value.length>0 && value.length<=128 &&
    value.trim()===value && !/[\u0000-\u001f\u007f]/.test(value);
}
export function proposeMembershipDecision(actorSnapshot: unknown, targetSnapshot: unknown, requestedMembershipId: unknown, body: unknown): DecisionResult {
  const id=positiveBigintIdSchema.safeParse(requestedMembershipId);
  const input=membershipDecisionSchema.safeParse(body);
  if(!id.success||!input.success)return deny("INVALID_MEMBERSHIP_DECISION");
  const actor=actorSchema.safeParse(actorSnapshot);
  if(!actor.success||actor.data.role!=="admin"||actor.data.membershipStatus!=="approved"||
     actor.data.accountStatus!=="approved"||actor.data.organizationStatus!=="active")return deny("MEMBERSHIP_ACCESS_DENIED");
  const target=targetSchema.safeParse(targetSnapshot);
  // Missing, malformed, peer or mismatched target data cannot yield a proposal.
  if(!target.success||target.data.organizationId!==actor.data.organizationId||
     target.data.membershipId!==id.data)return deny("MEMBERSHIP_NOT_FOUND");
  const a=actor.data,t=target.data;
  if(t.membershipId===a.membershipId||t.userId===a.userId||t.role==="admin")return deny("MEMBERSHIP_ACCESS_DENIED");
  if(t.membershipStatus!=="pending")return deny("MEMBERSHIP_STATE_CONFLICT");
  if(input.data.action==="approve"&&(t.accountStatus!=="approved"||!existingEmployeeId(t.employeeId)))return deny("MEMBERSHIP_STATE_CONFLICT");
  const decision=input.data;
  const proposal: MembershipDecisionProposal=Object.freeze({
    organizationId:a.organizationId,actorMembershipId:a.membershipId,targetMembershipId:t.membershipId,
    action:decision.action,expectedStatus:"pending",nextStatus:decision.action==="approve"?"approved":"rejected",
    previousRole:t.role,nextRole:decision.action==="approve"?decision.role:t.role,
  });
  return Object.freeze({ok:true,proposal});
}

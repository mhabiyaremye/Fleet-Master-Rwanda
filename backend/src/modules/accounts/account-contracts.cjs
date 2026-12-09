"use strict";
const { z } = require("zod");

const operationalRoleSchema = z.enum(["Driver", "Fleet Manager", "Finance Manager"]);
const userRoleSchema = z.enum(["Driver", "Fleet Manager", "Finance Manager", "admin"]);
const accountStatusSchema = z.enum(["pending", "approved", "rejected", "deactivated"]);
const accountTransitionSchema = z.enum(["approve", "reject", "deactivate", "reactivate"]);
const accountActionSchema = z.enum(["approve", "reject", "deactivate", "reactivate", "delete"]);
const deletableAccountStatusSchema = z.enum(["pending", "rejected", "deactivated"]);
const organizationStatusSchema = z.enum(["pending", "active", "suspended", "closed"]);
// Keep identifiers exact: no trimming, numeric coercion, or case conversion.
// Reject invalid strings without running BigInt on malformed input.
const positiveBigintIdSchema = z.string().refine(value =>
  /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const employeeIdSchema = z.string().min(1).max(128).refine(value =>
  value.trim().length > 0 && !value.includes("\0"));
const approveAccountSchema = z.strictObject({ employeeId: employeeIdSchema, role: operationalRoleSchema });
const accountReferenceSchema = z.strictObject({ employeeId: employeeIdSchema });
const deleteAccountSchema = z.strictObject({
  employeeId: employeeIdSchema, confirmation: employeeIdSchema, expectedStatus: deletableAccountStatusSchema,
}).refine(input => input.confirmation === input.employeeId, { path: ["confirmation"] });
// Shape only; NEVER accept this as proof of identity or membership from HTTP.
const membershipReferenceSchema = z.strictObject({
  organizationId: positiveBigintIdSchema,
  membershipId: positiveBigintIdSchema,
  userId: z.number().int().min(1).max(2147483647),
  employeeId: employeeIdSchema,
  role: userRoleSchema,
});
function parseAccountTransition(action, input) {
  if (action === "approve") return approveAccountSchema.safeParse(input);
  if (action === "reject" || action === "deactivate" || action === "reactivate") return accountReferenceSchema.safeParse(input);
  return { success: false };
}
function parseAccountAction(action, input) {
  return action === "delete" ? deleteAccountSchema.safeParse(input) : parseAccountTransition(action, input);
}
module.exports = {
  accountTransitionSchema, accountActionSchema, deletableAccountStatusSchema, deleteAccountSchema, parseAccountAction,
  operationalRoleSchema, userRoleSchema, accountStatusSchema, organizationStatusSchema,
  positiveBigintIdSchema, employeeIdSchema, approveAccountSchema, accountReferenceSchema,
  membershipReferenceSchema, parseAccountTransition,
};

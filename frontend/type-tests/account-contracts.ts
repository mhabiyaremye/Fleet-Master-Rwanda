import type { ApproveAccountInput, MembershipReference } from "../../shared/contracts/identity.js";
const valid: ApproveAccountInput = { employeeId: "EMP-001", role: "Driver" };
// @ts-expect-error An operational approval cannot grant administrator authority.
const invalid: ApproveAccountInput = { employeeId: "EMP-001", role: "admin" };
// @ts-expect-error BIGINT identifiers must never be coerced to JS numbers.
const wrongId: MembershipReference = { organizationId: 1, membershipId: "2", userId: 1, employeeId: "EMP-001", role: "Driver" };
void [valid, invalid, wrongId];

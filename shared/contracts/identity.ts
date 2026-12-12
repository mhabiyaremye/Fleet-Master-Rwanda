// Compile-time contracts shared by both projects. No runtime dependency or credentials.
// Identifiers are strings to preserve PostgreSQL BIGINT precision. Validation
// does not authenticate the caller or authorize a database connection.
export type OrganizationId = string;
export type MembershipId = string;
export type OperationalRole = "Driver" | "Fleet Manager" | "Finance Manager";
export type UserRole = OperationalRole | "admin";
export type AccountStatus = "pending" | "approved" | "rejected" | "deactivated";
export type OrganizationStatus = "pending" | "active" | "suspended" | "closed";
// Legacy global-account actions; never treat these as tenant membership authority.
export type AccountTransition = "approve" | "reject" | "deactivate" | "reactivate";
export type AccountAction = AccountTransition | "delete";
export type DeletableAccountStatus = Exclude<AccountStatus, "approved">;
export type DeleteAccountInput = Readonly<{ employeeId: string; confirmation: string; expectedStatus: DeletableAccountStatus }>;
export type ApproveAccountInput = Readonly<{ employeeId: string; role: OperationalRole }>;
export type AccountReferenceInput = Readonly<{ employeeId: string }>;
export type MembershipReference = Readonly<{
  organizationId: OrganizationId;
  membershipId: MembershipId;
  userId: number;
  employeeId: string;
  role: UserRole;
}>;

// Tenant membership decisions are separate from legacy global-account actions.
export type MembershipStatus = "pending" | "approved" | "rejected" | "deactivated";
export type MembershipDecisionInput =
  | Readonly<{ action: "approve"; role: OperationalRole }>
  | Readonly<{ action: "reject" }>;

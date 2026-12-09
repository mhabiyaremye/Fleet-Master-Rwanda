import type { z } from "zod";
import type { AccountStatus, AccountTransition, AccountAction, DeletableAccountStatus, DeleteAccountInput, OrganizationStatus, OperationalRole, UserRole, ApproveAccountInput, AccountReferenceInput, MembershipReference } from "../../shared/contracts/identity.js";
import type { accountStatusSchema, accountTransitionSchema, accountActionSchema, deletableAccountStatusSchema, deleteAccountSchema, organizationStatusSchema, operationalRoleSchema, userRoleSchema, approveAccountSchema, accountReferenceSchema, membershipReferenceSchema } from "../src/modules/accounts/account-contracts.cjs";
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
export type SchemaParity = [
  Assert<Equal<AccountStatus, z.infer<typeof accountStatusSchema>>>,
  Assert<Equal<AccountTransition, z.infer<typeof accountTransitionSchema>>>,
  Assert<Equal<AccountAction, z.infer<typeof accountActionSchema>>>,
  Assert<Equal<DeletableAccountStatus, z.infer<typeof deletableAccountStatusSchema>>>,
  Assert<Equal<DeleteAccountInput, Readonly<z.infer<typeof deleteAccountSchema>>>>,
  Assert<Equal<OrganizationStatus, z.infer<typeof organizationStatusSchema>>>,
  Assert<Equal<OperationalRole, z.infer<typeof operationalRoleSchema>>>,
  Assert<Equal<UserRole, z.infer<typeof userRoleSchema>>>,
  Assert<Equal<ApproveAccountInput, Readonly<z.infer<typeof approveAccountSchema>>>>,
  Assert<Equal<AccountReferenceInput, Readonly<z.infer<typeof accountReferenceSchema>>>>,
  Assert<Equal<MembershipReference, Readonly<z.infer<typeof membershipReferenceSchema>>>>
];

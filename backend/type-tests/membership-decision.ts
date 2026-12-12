import type {z} from "zod";
import type {MembershipStatus,MembershipDecisionInput} from "../../shared/contracts/identity.js";
import type {membershipStatusSchema,membershipDecisionSchema,MembershipDecisionProposal} from "../src/modules/accounts/tenant-membership-decision.mts";
type Equal<A,B>=(<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2)?true:false;
type Assert<T extends true>=T;
export type MembershipParity=[
 Assert<Equal<MembershipStatus,z.infer<typeof membershipStatusSchema>>>,
 Assert<Equal<MembershipDecisionInput,Readonly<z.infer<typeof membershipDecisionSchema>>>>
];
const good:MembershipDecisionInput={action:"approve",role:"Driver"};
// @ts-expect-error No admin promotion in the tenant decision contract.
const elevated:MembershipDecisionInput={action:"approve",role:"admin"};
// @ts-expect-error No role on rejection.
const rejected:MembershipDecisionInput={action:"reject",role:"Driver"};
// @ts-expect-error No numeric membership IDs.
const wrongId:MembershipDecisionProposal["targetMembershipId"]=1;
void [good,elevated,rejected,wrongId];

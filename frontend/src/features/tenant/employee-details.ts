import type { MembershipId } from "../../../../shared/contracts/identity.js";

export type EmployeeDetail = Readonly<{
 membership_id: MembershipId;
 employee_id: string | null;
 firstname: string | null;
 lastname: string | null;
 role: string | null;
 status: string;
 account_status: string;
}>;

export function employeeDetailsPath(id: unknown): string {
 if(typeof id!=="string"||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)throw Error("Invalid employee record.");
 return "/employees/"+id;
}
function nullableText(value: unknown): value is string | null {
 return value===null||typeof value==="string";
}
export function parseEmployeeDetail(value: unknown, expectedId: MembershipId): EmployeeDetail {
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid employee record.");
 const row=value as Record<string, unknown>;
 const {membership_id,employee_id,firstname,lastname,role,status,account_status}=row;
 if(Object.keys(row).length!==7||membership_id!==expectedId||!nullableText(employee_id)||
 !nullableText(firstname)||!nullableText(lastname)||!nullableText(role)||
 typeof status!=="string"||typeof account_status!=="string")throw Error("Invalid employee record.");
 return {membership_id:expectedId,employee_id,firstname,lastname,role,status,account_status};
}

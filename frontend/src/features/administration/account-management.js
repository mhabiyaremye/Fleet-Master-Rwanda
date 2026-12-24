export const accountRoles = Object.freeze(["Driver", "Fleet Manager", "Finance Manager"]);
export const accountLists = Object.freeze({
  pending: "/get-pending-users",
  approved: "/get-all-users",
  deactivated: "/get-deactivated-users",
  rejected: "/get-rejected-users",
});
const legacyEmpty = { pending: "You have no pending users", approved: "No users found" };
export async function readAccountList(response, status) {
  if (!Object.hasOwn(accountLists, status) || !response.ok) throw new Error("Account retrieval failed");
  const data = await response.json();
  // Compatibility with the existing API's exact, legacy empty-list responses.
  if (Object.hasOwn(legacyEmpty, status) && data?.success === false &&
      data.message === legacyEmpty[status] && !Object.hasOwn(data, "users")) return [];
  if (data?.success !== true || !Array.isArray(data.users) ||
      !data.users.every(user => user && typeof user.employee_id === "string" &&
        user.employee_id.trim() && user.status === status &&
        typeof user.email === "string" && user.role !== "admin") ||
      new Set(data.users.map(user => user.employee_id)).size !== data.users.length) {
    throw new Error("Invalid account response");
  }
  return data.users;
}
// Validate the entire snapshot before deriving any register or count.
export async function readAccountSnapshot(response) {
  if (!response.ok) throw new Error("Account retrieval failed");
  const data = await response.json();
  const statuses = Object.keys(accountLists);
  if (data?.success !== true || !Array.isArray(data.users) ||
      !data.users.every(user => user && typeof user.employee_id === "string" &&
        user.employee_id.trim() && statuses.includes(user.status) &&
        typeof user.email === "string" && user.role !== "admin") ||
      new Set(data.users.map(user => user.employee_id)).size !== data.users.length) {
    throw new Error("Invalid account snapshot");
  }
  const accounts = Object.fromEntries(statuses.map(status => [status, []]));
  for (const user of data.users) accounts[user.status].push(user);
  return {...accounts, all: data.users};
}
export function filterAccounts(users, query, role = "all") {
  const term = query.trim().toLocaleLowerCase();
  return users.filter(user => (role === "all" || user.role === role) &&
    [user.firstname, user.lastname, user.email, user.employee_id, [user.firstname, user.lastname].filter(Boolean).join(" ")]
      .some(value => typeof value === "string" && value.toLocaleLowerCase().includes(term)));
}
const operations = Object.freeze({
  approve: { status: "pending", endpoint: "/approval", label: "Approve account", success: "Account approved." },
  reject: { status: "pending", endpoint: "/rejected", label: "Reject account", success: "Account rejected." },
  deactivate: { status: "approved", endpoint: "/deactivated", label: "Deactivate account", success: "Account deactivated and active sessions revoked." },
  reactivate: { status: "deactivated", endpoint: "/reactivate", label: "Reactivate account", success: "Account reactivated." },
});
const validEmployeeId = value => typeof value === "string" && value.length <= 128 && value.trim().length > 0 && !value.includes("\0");
/** @param {import("../../../../shared/contracts/identity.js").AccountAction} action */
export function accountOperation(action, user, role = "", confirmation = "") {
  if(action==="delete"){
    if(!user||user.role==="admin"||!["pending","rejected","deactivated"].includes(user.status)||!validEmployeeId(user.employee_id)||confirmation!==user.employee_id)return null;
    return {endpoint:"/accounts",method:"DELETE",success:"Account permanently deleted.",body:{employeeId:user.employee_id,confirmation,expectedStatus:user.status}};
  }
  if (!Object.hasOwn(operations, action)) return null;
  const operation = operations[action];
  if (!user || user.status !== operation.status || user.role === "admin" ||
      !validEmployeeId(user.employee_id) ||
      (action === "reactivate" && !accountRoles.includes(user.role)) ||
      (action === "approve" && !accountRoles.includes(role))) return null;
  return { ...operation, body: { employeeId: user.employee_id, ...(action === "approve" ? { role } : {}) } };
}
export async function readAccountMutation(response) {
  if (!response.ok) throw new Error("Account operation failed");
  const data = await response.json();
  if (data?.success !== true) throw new Error("Account operation not confirmed");
}

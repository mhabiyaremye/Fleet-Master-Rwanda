import assert from "node:assert/strict";
import { test } from "node:test";
import { readAccountList, readAccountSnapshot, filterAccounts, accountOperation, readAccountMutation } from "../src/features/administration/account-management.js";
const response = (data, ok = true) => ({ ok, json: async () => data });
const pending = { employee_id: "EMP-001", firstname: "Test", lastname: "Employee", email: "test@example.invalid", status: "pending" };
test("account list accepts only the known legacy empty results", async () => {
  assert.deepEqual(await readAccountList(response({ success: false, message: "You have no pending users" }), "pending"), []);
  assert.deepEqual(await readAccountList(response({ success: false, message: "No users found" }), "approved"), []);
  assert.deepEqual(await readAccountList(response({ success: true, users: [] }), "deactivated"), []);
  await assert.rejects(readAccountList(response({ success: false, message: "Database error" }), "pending"));
  await assert.rejects(readAccountList(response({ success: false, message: "No users found" }, false), "approved"));
});
test("account lists reject wrong statuses, duplicate IDs and administrators", async () => {
  assert.deepEqual(await readAccountList(response({ success: true, users: [pending] }), "pending"), [pending]);
  for (const users of [[pending, pending], [{ ...pending, status: "approved" }], [{ ...pending, role: "admin" }]]) {
    await assert.rejects(readAccountList(response({ success: true, users }), "pending"));
  }
});
test("search matches full name, email, employee ID and selected role", () => {
  const users = [{ ...pending, role: "Driver" }, { ...pending, employee_id: "EMP-002", firstname: "Other", role: "Fleet Manager" }];
  assert.equal(filterAccounts(users, "test employee").length, 1);
  assert.equal(filterAccounts(users, "emp-002").length, 1);
  assert.equal(filterAccounts(users, "example.invalid", "Driver").length, 1);
  assert.equal(filterAccounts(users, "missing").length, 0);
});
test("operations require correct status and a non-administrator role for approval", () => {
  assert.equal(accountOperation("approve", pending, "admin"), null);
  assert.equal(accountOperation("deactivate", pending), null);
  assert.equal(accountOperation("deactivate", { ...pending, status: "approved", role: "admin" }), null);
  assert.deepEqual(accountOperation("approve", pending, "Fleet Manager").body, { employeeId: "EMP-001", role: "Fleet Manager" });
  assert.equal(accountOperation("reject", pending).endpoint, "/rejected");
  assert.equal(accountOperation("reactivate", { ...pending, status: "deactivated", role: "Driver" }).endpoint, "/reactivate");
});
test("account mutation requires explicit success", async () => {
  await readAccountMutation(response({ success: true }));
  await assert.rejects(readAccountMutation(response({ success: false })));
  await assert.rejects(readAccountMutation(response({ success: true }, false)));
});

test("permanent deletion requires eligible status and exact employee confirmation",()=>{assert.equal(accountOperation("delete",pending,"","wrong"),null);assert.equal(accountOperation("delete",{...pending,status:"approved"},"",pending.employee_id),null);assert.equal(accountOperation("delete",{...pending,role:"admin"},"",pending.employee_id),null);for(const status of ["pending","rejected","deactivated"]){const operation=accountOperation("delete",{...pending,status},"",pending.employee_id);assert.equal(operation.method,"DELETE");assert.equal(operation.body.expectedStatus,status);}});

test("ACC-01 account action builder rejects malformed identifiers, unknown actions and invalid reactivation roles",()=>{
  for(const employee_id of [""," ","\0","x".repeat(129),123]){
    const user={...pending,employee_id};
    assert.equal(accountOperation("approve",user,"Driver"),null);
    assert.equal(accountOperation("delete",user,"",employee_id),null);
    assert.equal(accountOperation("deactivate",{...user,status:"approved",role:"Driver"}),null);
  }
  for(const role of [undefined,null,"admin","invalid"])assert.equal(accountOperation("reactivate",{...pending,status:"deactivated",role}),null);
  assert.equal(accountOperation("suspend",pending),null);
  assert.deepEqual(accountOperation("deactivate",{...pending,status:"approved",role:"Driver"}).body,{employeeId:pending.employee_id});
});

test("one account snapshot derives all status registers and excludes duplicate or invalid identities", async()=>{
  const approved={...pending,employee_id:"EMP-002",status:"approved",role:"Driver"};
  const deactivated={...pending,employee_id:"EMP-003",status:"deactivated",role:"Driver"};
  const rejected={...pending,employee_id:"EMP-004",status:"rejected"};
  const users=[pending,approved,deactivated,rejected];
  const snapshot=await readAccountSnapshot(response({success:true,users}));
  assert.deepEqual(snapshot,{pending:[pending],approved:[approved],deactivated:[deactivated],rejected:[rejected],all:users});
  assert.deepEqual(await readAccountSnapshot(response({success:true,users:[]})),{pending:[],approved:[],deactivated:[],rejected:[],all:[]});
  for(const invalid of [[pending,{...approved,employee_id:pending.employee_id}],[{...pending,status:"unknown"}],[{...approved,role:"admin"}]]) {
    await assert.rejects(readAccountSnapshot(response({success:true,users:invalid})));
  }
  await assert.rejects(readAccountSnapshot(response({success:false,users:[]})));
  await assert.rejects(readAccountSnapshot(response({success:true,users:[]},false)));
});

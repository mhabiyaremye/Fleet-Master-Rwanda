"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { parseAccountTransition, positiveBigintIdSchema, membershipReferenceSchema, accountStatusSchema, organizationStatusSchema } = require("../src/modules/accounts/account-contracts.cjs");

test("account transition contracts accept only exact operation inputs", () => {
  const approval = { employeeId:"EMP-001", role:"Driver" };
  assert.deepEqual(parseAccountTransition("approve",approval).data,approval);
  for(const action of ["reject","reactivate"]){
    assert.deepEqual(parseAccountTransition(action,{employeeId:"EMP-001"}).data,{employeeId:"EMP-001"});
    assert.equal(parseAccountTransition(action,approval).success,false);
  }
  assert.equal(parseAccountTransition("delete",approval).success,false);
});
test("account transition contracts reject mass assignment, invalid roles and malformed identifiers", () => {
  for(const role of ["admin","driver",null,undefined,1])assert.equal(parseAccountTransition("approve",{employeeId:"EMP-001",role}).success,false);
  for(const employeeId of [null,1,""," ","\0","a".repeat(129),[],{}])assert.equal(parseAccountTransition("approve",{employeeId,role:"Driver"}).success,false);
  for(const field of ["organizationId","membershipId","status","userId","databaseUrl","password","__proto__","constructor"]){
    const extra = JSON.parse(JSON.stringify({employeeId:"EMP-001",role:"Driver"}) .replace(/}$/,","+JSON.stringify(field)+":\"forged\"}"));
    assert.equal(parseAccountTransition("approve",extra).success,false,field);
  }
  for(const value of [null,undefined,[],true,"EMP-001"])assert.equal(parseAccountTransition("reject",value).success,false);
  assert.deepEqual(parseAccountTransition("reject",{employeeId:" EMP-001 "}).data,{employeeId:" EMP-001 "});
});
test("BIGINT IDs preserve precision and reject noncanonical or out-of-range values", () => {
  for(const id of ["1","9007199254740993","9223372036854775807"])assert.equal(positiveBigintIdSchema.parse(id),id);
  for(const id of ["0","01","-1","1.0","1e3"," 1","9223372036854775808","x","",1,null,{}, "9".repeat(100)])assert.equal(positiveBigintIdSchema.safeParse(id).success,false);
});
test("membership contract is a strict shape, not authority", () => {
  const a={organizationId:"1",membershipId:"2",userId:3,employeeId:"EMP-001",role:"Driver"};
  assert.deepEqual(membershipReferenceSchema.parse(a),a);
  for(const invalid of [{...a,organizationId:1},{...a,userId:2147483648},{...a,role:"owner"},{...a,connectionString:"secret"},{...a,verified:true}])assert.equal(membershipReferenceSchema.safeParse(invalid).success,false);
  assert.equal(accountStatusSchema.safeParse("active").success,false);
  assert.equal(organizationStatusSchema.safeParse("approved").success,false);
});

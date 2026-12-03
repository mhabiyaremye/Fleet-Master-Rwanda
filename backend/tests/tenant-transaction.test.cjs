"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {withTenantTransaction,TenantAccessDenied}=require("../src/middleware/tenant-transaction.js");
const args={identity:{userId:1,sid:"00000000-0000-4000-8000-000000000001"},organizationId:"1",allowedRoles:["Driver"]};
function fixture({role="Driver",rollbackFails=false,contaminated=false}={}){
 const calls=[];let released,scoped=false;
 const client={async query(sql){calls.push(sql);if(sql==="ROLLBACK"&&rollbackFails)throw Error("rollback");if(sql.includes("current_setting"))return {rows:[{organization_id:contaminated?"99":scoped?"1":null,membership_id:scoped?"2":null}]};if(sql.includes("FROM public.user_sessions"))return {rows:[{organization_id:"1",membership_id:"2",user_id:1,employee_id:"D-1",role}]};if(sql.includes("set_config"))scoped=true;return {rows:[],command:sql==="COMMIT"?"COMMIT":undefined};},release(value){released=value;}};
 return {pool:{connect:async()=>client},calls,get released(){return released;}};
}
test("tenant transaction locks authority, sets local context and commits before returning",async()=>{
 const f=fixture();assert.equal(await withTenantTransaction(f.pool,args,async(_,ctx)=>{assert.equal(ctx.role,"Driver");return 42;}),42);
 assert.equal(f.calls[0],"BEGIN");assert.match(f.calls.find(s=>s.includes("FROM public.user_sessions")),/FOR SHARE OF u,m,o,s/);
 assert.ok(f.calls.some(s=>s.includes("set_config('fmr.organization_id',$1,true)")));assert.equal(f.calls.at(-1),"COMMIT");assert.equal(f.released,false);
});
test("wrong membership role denies work and rolls back",async()=>{const f=fixture({role:"admin"});await assert.rejects(withTenantTransaction(f.pool,args,()=>{throw Error("Unexpected work");}),TenantAccessDenied);assert.equal(f.calls.at(-1),"ROLLBACK");});
test("callback failures roll back and destroy client if rollback fails",async()=>{const f=fixture({rollbackFails:true});await assert.rejects(withTenantTransaction(f.pool,args,()=>{throw Error("work failed");}),/work failed/);assert.equal(f.released,true);});
test("contaminated pooled context is rejected and discarded",async()=>{const f=fixture({contaminated:true});await assert.rejects(withTenantTransaction(f.pool,args,()=>{throw Error("Unexpected work");}),/Unexpected database tenant context/);assert.equal(f.released,true);});
test("empty role allowlist denies before acquiring connection",async()=>{await assert.rejects(withTenantTransaction({connect(){throw Error("Unexpected connect");}},{...args,allowedRoles:[]},()=>{}),TenantAccessDenied);});
